# Studio 私有 COS 实施计划

**目标**是让 Studio 使用私有 COS，校验迁移现有媒体，并支持独立的加速访问端点。

**设计**见 [Studio 私有 COS 存储](../specs/2026-11-29-private-cos-design.md)。

## 实施与核对

- [x] 在 `tests/advanced/media-migration.test.ts` 固定复制、重复运行、只读校验、缺失源和同键冲突的预期。加入 `scripts/migrate-media-to-s3.ts`，复用 `S3Storage`。对磁盘和桶逐个流式校验。
- [x] 在 `tests/advanced/original-media.test.ts` 验证站内视频读取、显式加速播放和拒绝未授权请求。让 S3 支持独立的签名端点，普通播放器可从加速路径回落到同源。
- [x] 在 `docs/OPERATIONS.md` 记录腾讯云配置、在线预复制、停写校验、发布和回滚流程。用合成库、私有对象和 `/studio` 验收上述行为。
- [ ] 运行 lint、类型检查、测试和构建。更新固定验收环境，提交 PR 并等待检查。合并后记录发布版本及迁移清单摘要，验证线上旧视频及一笔新媒体读写。
