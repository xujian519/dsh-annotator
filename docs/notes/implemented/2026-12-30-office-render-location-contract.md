# Note: 适配 officeKit.render 的 location 契约并兼容旧宿主

Status: implemented

## Problem

桌面端 DSH 0.4.1-alpha.1 把 `remote:officeKit` 的 `render` 第二个参数从原始路径字符串改成了 location 对象 `{ path, hostId? }`（wire 字段名为 `location`）。本插件仍按旧契约调用 `render(sessionId, path, 'foreground', signal)`，请求在网关边界校验就被拒绝，用户看到：

```
Office 文档转换失败：typert gateway: officeKit/render: wire field "location" failed boundary validation
```

转换从未开始。同时，仓库的隔离验证宿主（本地 DSH 0.4.0-rc.1）仍是旧的字符串契约，直接改成对象会让旧宿主不可用。

## Decision

- `src/client/office-remote.ts` 增加 `OfficeLocation { path; hostId? }`，`OfficeKitNamespace.render` 第二个参数声明为 `OfficeLocation | string`，`OfficeRenderFailure.details` 补充网关故障携带的 `endpoint`/`field`。
- `createOfficeRender` 一律先用 `{ path }` 调用当前契约；只有返回 `gateway/input-invalid` 且 `details.endpoint === 'officeKit/render'`、`details.field === 'path'` 时，判定为旧宿主（0.4.0 及更早）把该字段绑成原始字符串，再以 `path` 字符串重试一次。其他错误原样返回，不重试。
- `OfficeBody` 的调用面与行为不变：仍先把会话相对地址解析成绝对路径，仍拒绝带 `hostId` 的远端宿主地址。

## Alternatives considered

- **只按新契约传 `{ path }`**：修好桌面端，但本地 `deepseek-harness` 0.4.0-rc.1 上的真浏览器验收与旧用户的 web 宿主会回归。
- **只按旧契约传字符串**：就是当前报错本身，无法修复。
- **从 `remote:officeKit` 实例上读私有 `methods` map 判断参数 wire 名**：宿主 `RemoteNamespaceService` 的内部字段不属于公开契约，宿主重构即坏。
- **把 `hostId` 一并传给远端宿主**：新版 `render` 已支持远端执行宿主，但本插件的地址解析、侧车保存与发送链路尚未为远端宿主验证过，留待独立变更。

## Consequences

- 新宿主（0.4.1-alpha.1）第一次调用即通过；旧宿主（0.4.0-rc.1）多一次在参数校验阶段被拒的往返（不发生转换），随后重试成功。
- 远端执行宿主的 Office 文档仍显示不可用降级态，与之前一致。
- 验证：`pnpm run check` 全绿（每文件四项覆盖率 100%）；`pnpm run build` 通过；隔离真宿主 0.4.0-rc.1 + Chromium 跑 `acceptance.py` 全格式通过（Office 走旧宿主重试分支）；读取桌面端 0.4.1-alpha.1 `app.asar` 内 `typert.host.js`/`typert.remote-client.js` 确认 `location` 为 `z.strictObject({ hostId?, path })`，新契约调用 `{ path }` 与该 schema 及位置参数映射一致。
- 前序相关记录：[2026-12-27 Office 文档标注](./2026-12-27-office-annotation.md)、[2026-12-27 相对路径解析修复](./2026-12-27-office-relative-path-resolution.md)。
