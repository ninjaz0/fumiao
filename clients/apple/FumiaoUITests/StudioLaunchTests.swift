import Network
import XCTest

/// A second site on another loopback port. It serves a guest API and has no Studio page.
private final class GuestSite {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "FumiaoUITests.guest")
    private var receivedSession = false

    var sawSessionCookie: Bool { queue.sync { receivedSession } }

    init() throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
    }

    func start() throws -> URL {
        let ready = XCTestExpectation(description: "Guest API is listening")
        listener.stateUpdateHandler = { state in
            switch state {
            case .ready, .failed: ready.fulfill()
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self, queue] connection in
            guard let self else { connection.cancel(); return }
            connection.start(queue: queue)
            self.receive(connection, Data())
        }
        listener.start(queue: queue)
        guard XCTWaiter.wait(for: [ready], timeout: 5) == .completed, let port = listener.port else {
            throw NSError(domain: "GuestSite", code: 1)
        }
        return URL(string: "http://127.0.0.1:\(port.rawValue)")!
    }

    func stop() { listener.cancel() }

    private func receive(_ connection: NWConnection, _ prefix: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [self] data, _, done, error in
            let bytes = prefix + (data ?? Data())
            guard error == nil, bytes.count <= 65536 else { connection.cancel(); return }
            let request = String(decoding: bytes, as: UTF8.self)
            guard let end = request.range(of: "\r\n\r\n") else {
                if done { connection.cancel() } else { receive(connection, bytes) }
                return
            }
            let headers = request[..<end.lowerBound].components(separatedBy: "\r\n")
            if headers.contains(where: { $0.lowercased().hasPrefix("cookie:") && $0.contains("fm_session=") }) {
                receivedSession = true
            }
            let path = headers.first?.split(separator: " ").dropFirst().first ?? ""
            let status: String, body: String
            if path == "/health" {
                (status, body) = ("200 OK", #"{"service":"fumiao","ok":true}"#)
            } else if path.hasPrefix("/api/") {
                (status, body) = ("401 Unauthorized", #"{"detail":"请先登录"}"#)
            } else {
                (status, body) = ("404 Not Found", #"{"detail":"Not Found"}"#)
            }
            let reply = "HTTP/1.1 \(status)\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: \(body.utf8.count)\r\n\r\n\(body)"
            connection.send(content: Data(reply.utf8), completion: .contentProcessed { _ in connection.cancel() })
        }
    }
}

final class StudioLaunchTests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }

    @MainActor private func launch(_ app: XCUIApplication, at origin: URL) {
        app.launchArguments = ["-FumiaoServerOrigin", origin.absoluteString]
        app.launch()
    }

    @MainActor private func activate(_ element: XCUIElement) {
        XCTAssertTrue(element.waitForExistence(timeout: 15))
        #if os(macOS)
        element.click()
        #else
        element.tap()
        #endif
    }

    @MainActor private func checkNativeLogin(_ app: XCUIApplication) {
        XCTAssertTrue(app.textFields["login.username"].waitForExistence(timeout: 25))
        XCTAssertTrue(app.secureTextFields["login.password"].exists)
        XCTAssertTrue(app.buttons["login.submit"].exists)
        XCTAssertEqual(app.webViews.count, 0, "Sign-in must be a native form.")
    }

    @MainActor private func capture(_ name: String, in app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor private func signIn(to app: XCUIApplication, name: String, password: String) {
        checkNativeLogin(app)
        let field = app.textFields["login.username"]
        activate(field)
        field.typeText(name)
        let secret = app.secureTextFields["login.password"]
        activate(secret)
        secret.typeText(password)
        activate(app.buttons["login.submit"])
    }

    @MainActor private func openSection(_ id: String, title: String, in app: XCUIApplication) {
        #if os(iOS)
        let tab = app.tabBars.buttons[title]
        if tab.waitForExistence(timeout: 2) {
            activate(tab)
            return
        }
        #endif
        let items = app.descendants(matching: .any)
        let navigation = items.matching(identifier: "nav." + id).firstMatch
        if navigation.exists {
            activate(navigation)
        } else {
            // On macOS the sidebar exposes the selectable row under its visible title.
            activate(items.matching(NSPredicate(format: "label == %@ OR title == %@", title, title)).firstMatch)
        }
    }

    @MainActor func testGuestCanSignInWithoutAWebsite() throws {
        let site = try GuestSite()
        defer { site.stop() }
        let app = XCUIApplication()
        launch(app, at: try site.start())
        checkNativeLogin(app)
    }

    #if FUMIAO_LOCAL_STUDIO
    private struct Fixture: Decodable {
        let apiOrigin, libraryOrigin: URL
        let username, password, prompt: String
    }

    private func localFixture() throws -> Fixture {
        let resource = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "StudioFixture", withExtension: "json"))
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: resource))
        for url in [fixture.apiOrigin, fixture.libraryOrigin] {
            guard url.scheme == "http", url.host == "127.0.0.1" else {
                throw NSError(domain: "Expected a disposable loopback API", code: 1)
            }
        }
        return fixture
    }

    @MainActor func testCreatePlayAndSavePrivateVideo() throws {
        let fixture = try localFixture()
        let app = XCUIApplication()
        launch(app, at: fixture.apiOrigin)
        signIn(to: app, name: fixture.username, password: fixture.password)

        func control(_ id: String) -> XCUIElement {
            app.descendants(matching: .any).matching(identifier: id).firstMatch
        }
        func openComposer() -> XCUIElement {
            let input = control("composer.prompt")
            if !input.waitForExistence(timeout: 4) { openSection("create", title: "创作", in: app) }
            XCTAssertTrue(input.waitForExistence(timeout: 20))
            XCTAssertEqual(app.webViews.count, 0, "The composer must accept input natively.")
            return input
        }
        let editor = openComposer()
        activate(editor)
        editor.typeText(fixture.prompt)

        // The unfinished draft and login belong to this account on this server.
        app.terminate()
        let other = try GuestSite()
        defer { other.stop() }
        launch(app, at: try other.start())
        checkNativeLogin(app)
        XCTAssertFalse(app.staticTexts[fixture.prompt].exists)
        app.terminate()
        XCTAssertFalse(other.sawSessionCookie, "The second origin received the first site's login.")
        launch(app, at: fixture.apiOrigin)
        let restored = openComposer()
        XCTAssertEqual(restored.value as? String, fixture.prompt)
        capture("Native-composer", in: app)

        let generate = app.buttons["composer.submit"]
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: generate)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 25), .completed)
        activate(generate)
        let job = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier BEGINSWITH 'job.' AND label CONTAINS %@", fixture.prompt)
        ).firstMatch
        if !job.waitForExistence(timeout: 4) { openSection("tasks", title: "任务", in: app) }
        XCTAssertTrue(job.waitForExistence(timeout: 45))
        activate(job)
        XCTAssertEqual(app.webViews.count, 0, "The result must open in a native detail view.")
        let play = app.buttons["player.play"]
        XCTAssertTrue(play.waitForExistence(timeout: 100))
        activate(play)
        activate(app.buttons["player.pause"])
        capture("Native-video-result", in: app)
        activate(app.buttons["result.save"])
        let saved = control("result.saved")
        XCTAssertTrue(saved.waitForExistence(timeout: 45))
        let favorite = app.buttons["result.favorite"]
        for label in ["已收藏", "收藏"] {
            activate(favorite)
            let updated = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", label), object: favorite)
            XCTAssertEqual(XCTWaiter.wait(for: [updated], timeout: 10), .completed)
        }
    }

    @MainActor func testScrollThrough360NativeVideoResults() throws {
        let app = XCUIApplication()
        launch(app, at: try localFixture().libraryOrigin)
        signIn(to: app, name: "motion", password: "motion-fixture")
        openSection("library", title: "资产库", in: app)
        let firstID = "result.sample-0.mp4"
        let first = app.descendants(matching: .any).matching(identifier: firstID).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 25))
        // Keep an index-bound scroll view after its first tile leaves the accessibility tree.
        let viewport = try XCTUnwrap(app.scrollViews.allElementsBoundByIndex.first {
            $0.descendants(matching: .any).matching(identifier: firstID).firstMatch.exists
        })
        XCTAssertEqual(app.webViews.count, 0)
        var metrics: [XCTMetric] = [XCTCPUMetric(application: app)]
        #if os(iOS)
        metrics.append(XCTOSSignpostMetric.scrollingAndDecelerationMetric)
        #endif
        #if compiler(>=6.2)
        if #available(iOS 26, macOS 26, *) {
            metrics.append(XCTHitchMetric(application: app))
        }
        #endif
        let options = XCTMeasureOptions()
        options.iterationCount = 4
        measure(metrics: metrics, options: options) {
            #if os(macOS)
            viewport.scroll(byDeltaX: 0, deltaY: -650)
            #else
            viewport.swipeUp(velocity: .fast)
            #endif
        }
        XCTAssertFalse(first.isHittable, "The measured gestures must move the native results grid.")
        capture("Native-library-after-scroll", in: app)
    }
    #endif

    #if FUMIAO_LIVE_VERIFICATION
    @MainActor func testProductionGuestEntry() {
        let app = XCUIApplication()
        app.launch()
        checkNativeLogin(app)
        capture("Native-production-login", in: app)
    }
    #endif
}
