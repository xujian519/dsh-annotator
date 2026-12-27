# Note: 修复 Office 预览把会话相对路径传给 officeKit 导致的转换失败

Status: implemented

## Problem

桌面端打开 Office 文档时提示「office 文档转换失败：Office path must be absolute.」。`OfficeAnnotatorBody` 从预览地址 `dsh-resource://file/session/<sessionId>/<path>` 解析出 `path` 后直接调用 `remote:officeKit` 的 `render(sessionId, path, …)`；当预览地址携带的是会话相对路径（如 `report.docx`）时，路径未经解析就到达宿主 `officeKit.renderFile()`，触发其绝对路径校验（`Office path must be absolute.`），文档无法转换。既有单测把这一行为（`renderOffice('s1', 'doc.docx')`）当成了预期，因此门禁没有拦住。

## Decision

- `src/shared/address.ts` 新增 `isAbsoluteFilePath()`（POSIX 前导 `/`、Windows 盘符 `C:/`/`C:\`、UNC `\\` 前缀）。
- `src/client/OfficeBody.tsx`：地址解析出相对路径时，先经已有的 `DocumentSeat.load(address, signal)`（插件自己的 `GET /annotation` 路由，宿主按会话目录解析并返回 `figure.path` 绝对路径）取得绝对路径，再交给 `renderOffice(scope, path, signal)`；绝对路径地址仍直接转换，不增加请求。`seat` 通过 ref 读取（与 `PdfBody` 同一写法），不因注入对象重建而重启转换；组件卸载/切换 revision 后晚到的解析结果被丢弃。
- 测试：`tests/office-body.spec.tsx` 相对路径用例改为断言先 `seat.load` 再以 `/w/a.docx` 转换，并补「绝对路径不调用 load」「解析失败显示错误且不转换」「卸载后晚到的解析结果被忽略」；`tests/address.spec.ts` 覆盖 `isAbsoluteFilePath` 的 POSIX/Windows/相对输入。

## Alternatives considered

- **新增宿主路由专门解析路径给客户端**：需要改 Host/Client 契约（AGENTS §8 ask first），而现有 `/annotation` 路由已返回解析后的绝对路径，复用即可。
- **把 `remote:officeKit` 改成由宿主解析相对路径**：`officeKit` 属于 DSH 宿主包，不属于本插件；本插件的接口约定是 `render` 接收绝对路径。
- **在客户端拼接 `/` + encoded address 猜路径**：拿不到会话工作目录（可能由持久化 header 或工作区注册表提供），且绕过宿主校验。

## Consequences

- 会话相对地址的 Office 文档可正常转换；绝对地址路径行为不变。
- 相对地址打开时会多一次插件自身的 `GET /annotation` 请求（宿主会顺带计算源文件 sha256 并读取侧车），绝对地址无额外开销。
- 需要重新执行 `pnpm run build` 更新 `lib/` 后桌面端才会生效。

相关：[Office 文档标注](./2026-12-27-office-annotation.md)。
