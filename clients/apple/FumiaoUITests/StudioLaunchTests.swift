import Network
import XCTest

/// A private loopback site exercises the installed app and real WebKit without a live account.
private final class StudioSite {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "FumiaoUITests.loopback")

    private let cookieName: String
    private let sessionID = UUID().uuidString
    private let checkoutGateway: URL?

    init(port: NWEndpoint.Port = .any, cookieName: String = UUID().uuidString, checkoutGateway: URL? = nil) throws {
        self.cookieName = cookieName
        self.checkoutGateway = checkoutGateway
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
        parameters.allowLocalEndpointReuse = true
        listener = try NWListener(using: parameters)
    }

    func start() throws -> URL {
        let ready = XCTestExpectation(description: "Loopback site ready")
        listener.stateUpdateHandler = { state in
            switch state {
            case .ready, .failed:
                ready.fulfill()
            default:
                break
            }
        }
        listener.newConnectionHandler = { [weak self, queue] connection in
            guard let self else { connection.cancel(); return }
            connection.start(queue: queue)
            readRequest(connection, bytes: Data())
        }
        listener.start(queue: queue)
        guard XCTWaiter.wait(for: [ready], timeout: 5) == .completed, let port = listener.port else {
            throw NSError(domain: "StudioSite", code: 1)
        }
        return URL(string: "http://127.0.0.1:\(port.rawValue)")!
    }

    func stop() {
        listener.cancel()
    }

    private func readRequest(_ connection: NWConnection, bytes: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [self] data, _, done, error in
            let request = bytes + (data ?? Data())
            guard error == nil, request.count <= 16384 else {
                connection.cancel()
                return
            }
            let header = String(decoding: request, as: UTF8.self)
            guard header.contains("\r\n\r\n") else {
                if done { connection.cancel() } else { readRequest(connection, bytes: request) }
                return
            }
            let path = header.split(separator: " ").dropFirst().first
            let cookies = header.components(separatedBy: "\r\n")
                .first(where: { $0.lowercased().hasPrefix("cookie:") }) ?? ""
            if path == "/test-checkout", let checkoutGateway, let port = listener.port {
                let location = checkoutGateway.appendingPathComponent("test-gateway").absoluteString + "?port=\(port.rawValue)"
                let response = "HTTP/1.1 303 See Other\r\nLocation: \(location)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
                return
            }
            let content: String
            switch path {
            case "/studio":
                let label: String
                if cookies.contains("\(cookieName)=\(sessionID)") {
                    label = "打开上次的作品"
                } else if cookies.contains("\(cookieName)=") {
                    label = "收到其他站点的会话"
                } else {
                    label = "打开测试作品"
                }
                if checkoutGateway != nil {
                    content = """
                        <script>sessionStorage.setItem('studio-checkout', 'open')</script>
                        <a href='/test-checkout' target='_blank' rel='noopener'>前往测试收银台</a>
                        """
                } else {
                    content = "<a href='/studio?workspace=42'>\(label)</a>"
                }
            case let path? where path.hasPrefix("/test-gateway?port="):
                guard let port = UInt16(path.dropFirst("/test-gateway?port=".count)), port > 0 else { connection.cancel(); return }
                content = "<a href='http://127.0.0.1:\(port)/payments/return?out_trade_no=apple-test'>返回弗淼订单</a>"
            case "/payments/return?out_trade_no=apple-test" where cookies.contains("\(cookieName)=\(sessionID)"):
                content = """
                    <p id='receipt'></p>
                    <script>document.getElementById('receipt').textContent = sessionStorage.getItem('studio-checkout') === 'open' ? '原工作台已收到回执' : '回执仍在支付窗口'</script>
                    """
            case "/studio?workspace=42":
                content = """
                    <button onclick="history.back()">返回测试工作台</button>
                    <button onclick="this.textContent = confirm('删除测试草稿？') ? '已删除测试草稿' : '已保留测试草稿'">处理测试草稿</button>
                    <button onclick="document.querySelector('input').click()">上传参考图片</button>
                    <input type="file" accept="image/png" hidden onchange="if (this.files.length) document.getElementById('chosen').textContent = this.files[0].name + ' (' + this.files[0].size + ')'">
                    <p id="chosen">尚未选择图片</p>
                    """
            default:
                content = "<p>未知测试路径</p>"
            }
            let html = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><main>\(content)</main>"
            let response = "HTTP/1.1 200 OK\r\nCache-Control: no-store\r\nSet-Cookie: \(cookieName)=\(sessionID); Path=/; Max-Age=3600; HttpOnly; SameSite=Strict\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(html.utf8.count)\r\nConnection: close\r\n\r\n\(html)"
            connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
        }
    }
}

final class StudioLaunchTests: XCTestCase {
    @MainActor
    private func activate(_ element: XCUIElement) {
        #if os(macOS)
        element.click()
        #else
        element.tap()
        #endif
    }

    #if os(macOS)
    @MainActor
    func testChooseReferenceImage() throws {
        let sample = try XCTUnwrap(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XxqoAAAAASUVORK5CYII="))
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("reference-\(UUID()).png")
        try sample.write(to: file, options: .withoutOverwriting)
        defer { try? FileManager.default.removeItem(at: file) }
        let site = try StudioSite()
        defer { site.stop() }
        let app = XCUIApplication()
        app.launchArguments = ["-FumiaoServerOrigin", try site.start().absoluteString]
        app.launch()
        let web = app.webViews.firstMatch
        let entry = web.links["打开测试作品"].firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 20))
        entry.click()
        let upload = web.buttons["上传参考图片"].firstMatch
        XCTAssertTrue(upload.waitForExistence(timeout: 10))
        upload.click()
        let cancelNames = ["取消", "Cancel"]
        let cancel = app.buttons.matching(NSPredicate(format: "label IN %@ OR title IN %@", cancelNames, cancelNames)).firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 10))
        cancel.click()
        XCTAssertTrue(web.staticTexts["尚未选择图片"].exists)
        upload.click()
        XCTAssertTrue(cancel.waitForExistence(timeout: 10))
        app.typeKey("g", modifierFlags: [.command, .shift])
        app.typeText(file.path)
        app.typeKey(.return, modifierFlags: [])
        let result = web.staticTexts["\(file.lastPathComponent) (\(sample.count))"]
        if !result.waitForExistence(timeout: 1) {
            let openNames = ["打开", "Open"]
            let open = app.buttons.matching(NSPredicate(format: "label IN %@ OR title IN %@", openNames, openNames)).firstMatch
            XCTAssertTrue(open.waitForExistence(timeout: 10))
            open.click()
        }
        XCTAssertTrue(result.waitForExistence(timeout: 10))
    }
    #endif

    #if FUMIAO_LOCAL_STUDIO && os(iOS)
    @MainActor
    func testGeneratePlayAndDownloadPrivateVideo() throws {
        struct Fixture: Decodable {
            let origin: URL
            let username, password, prompt: String
        }
        let file = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "StudioFixture", withExtension: "json"))
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: file))
        guard fixture.origin.scheme == "http", fixture.origin.host == "127.0.0.1" else {
            return XCTFail("A disposable loopback Studio is required for generation.")
        }
        let app = XCUIApplication()
        app.launchArguments = ["-FumiaoServerOrigin", fixture.origin.absoluteString]
        app.launch()
        let web = app.webViews.firstMatch
        let username = web.textFields.firstMatch
        XCTAssertTrue(username.waitForExistence(timeout: 30))
        activate(username)
        username.typeText(fixture.username)
        let password = web.secureTextFields.firstMatch
        activate(password)
        password.typeText(fixture.password)
        activate(web.buttons["登录"].firstMatch)

        let editor = web.descendants(matching: .any).matching(
            NSPredicate(format: "label == %@ OR identifier == %@", "提示词", "prompt")
        ).firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 30))
        activate(editor)
        editor.typeText(fixture.prompt)
        let generate = web.buttons["生成"].firstMatch
        XCTAssertTrue(generate.waitForExistence(timeout: 20))
        activate(generate)
        let result = web.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "预览视频 #")).firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 60))
        activate(result)
        XCTAssertTrue(web.staticTexts[fixture.prompt].firstMatch.waitForExistence(timeout: 10))
        let play = web.buttons["播放"].firstMatch
        XCTAssertTrue(play.waitForExistence(timeout: 90))
        activate(play)
        let pause = web.buttons["暂停"].firstMatch
        XCTAssertTrue(pause.waitForExistence(timeout: 15))
        activate(pause)
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = "Studio-iPhone-private-video"
        image.lifetime = .keepAlways
        add(image)
        let download = web.links["下载"].firstMatch
        XCTAssertTrue(download.waitForExistence(timeout: 10))
        activate(download)
        let finished = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@ OR label CONTAINS %@", "下载完成", "已下载", "已保存")
        ).firstMatch
        XCTAssertTrue(finished.waitForExistence(timeout: 30))
    }
    #endif

    #if FUMIAO_LIVE_VERIFICATION && os(iOS)
    @MainActor
    func testProductionGuestEntry() {
        let app = XCUIApplication()
        app.launch()
        let web = app.webViews.firstMatch
        let login = web.buttons["登录"].firstMatch
        XCTAssertTrue(login.waitForExistence(timeout: 40))
        let entry = XCTAttachment(screenshot: app.screenshot())
        entry.name = "Studio-iPhone-login"
        entry.lifetime = .keepAlways
        add(entry)
        activate(web.links["注册"].firstMatch)
        XCTAssertTrue(web.buttons["注册并登录"].firstMatch.waitForExistence(timeout: 10))
        let registration = XCTAttachment(screenshot: app.screenshot())
        registration.name = "Studio-iPhone-registration"
        registration.lifetime = .keepAlways
        add(registration)
        activate(web.links["登录"].firstMatch)
        XCTAssertTrue(login.waitForExistence(timeout: 10))
    }
    #endif

    @MainActor
    func testPaymentWindowReturnsToOriginalStudioSession() throws {
        let gateway = try StudioSite()
        defer { gateway.stop() }
        let merchant = try StudioSite(checkoutGateway: try gateway.start())
        defer { merchant.stop() }
        let app = XCUIApplication()
        app.launchArguments = ["-FumiaoServerOrigin", try merchant.start().absoluteString]
        app.launch()
        let checkout = app.webViews.links["前往测试收银台"].firstMatch
        XCTAssertTrue(checkout.waitForExistence(timeout: 20))
        activate(checkout)
        let returnToStudio = app.webViews.links["返回弗淼订单"].firstMatch
        XCTAssertTrue(returnToStudio.waitForExistence(timeout: 15))
        activate(returnToStudio)
        XCTAssertTrue(app.webViews.staticTexts["原工作台已收到回执"].firstMatch.waitForExistence(timeout: 15))
        let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: returnToStudio)
        XCTAssertEqual(XCTWaiter.wait(for: [dismissed], timeout: 5), .completed)
    }

    @MainActor
    func testTwoSitesOnTheSameHostKeepTheirOwnSessions() throws {
        let cookieName = "qa-" + UUID().uuidString
        let first = try StudioSite(cookieName: cookieName)
        let second = try StudioSite(cookieName: cookieName)
        defer {
            first.stop()
            second.stop()
        }
        let firstURL = try first.start()
        let secondURL = try second.start()
        let app = XCUIApplication()

        for (url, link) in [(firstURL, "打开测试作品"), (secondURL, "打开测试作品"), (firstURL, "打开上次的作品")] {
            app.launchArguments = ["-FumiaoServerOrigin", url.absoluteString]
            app.launch()
            let page = app.webViews.links[link].firstMatch
            XCTAssertTrue(page.waitForExistence(timeout: 20))
            activate(page)
            let back = app.webViews.buttons["返回测试工作台"].firstMatch
            XCTAssertTrue(back.waitForExistence(timeout: 10))
            activate(back)
            XCTAssertTrue(app.webViews.links.firstMatch.waitForExistence(timeout: 10))
            app.terminate()
        }
    }

    @MainActor
    func testConfiguredStudioAndReturnFromResult() throws {
        let site = try StudioSite()
        defer { site.stop() }
        let origin = try site.start()
        let app = XCUIApplication()
        app.launchArguments = ["-FumiaoServerOrigin", origin.absoluteString]
        app.launch()
        let open = app.webViews.links["打开测试作品"].firstMatch
        XCTAssertTrue(open.waitForExistence(timeout: 20))
        activate(open)
        let back = app.webViews.buttons["返回测试工作台"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 10))
        #if os(iOS)
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        #endif
        activate(app.webViews.buttons["处理测试草稿"].firstMatch)
        let cancelNames = ["取消", "Cancel"]
        let cancel = app.buttons.matching(NSPredicate(format: "label IN %@ OR title IN %@", cancelNames, cancelNames)).firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 10))
        activate(cancel)
        XCTAssertTrue(app.webViews.buttons["已保留测试草稿"].firstMatch.waitForExistence(timeout: 10))
        activate(back)
        let returned = app.webViews.links.firstMatch
        XCTAssertTrue(returned.waitForExistence(timeout: 10))
        XCTAssertTrue(["打开测试作品", "打开上次的作品"].contains(returned.label))
    }
}
