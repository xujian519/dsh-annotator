# Note: 对齐宿主的 `dsh-resource://file/` 地址语法

Status: implemented

## Problem

`src/shared/address.ts` 自带一套 `parseFileAddress()`，与宿主 `packages/util/workspace-path/src/file-address.ts` 的规范逐渐分叉：

- `absolute/<path>` 在宿主语法里是「绝对路径去掉前导 `/`」：`absoluteFileAddress('/tmp/a.png')` 产出 `dsh-resource://file/absolute/tmp/a.png`，解析回去是 `/tmp/a.png`。旧解析器却把 `tmp/a.png` 当相对路径，导致 macOS/Linux 下 `absolute` 作用域的 POSIX 地址在宿主路由里无法解析；Office 的 `isAbsoluteFilePath()` 也会误判为相对路径。UNC 地址（`absolute//server/share/x`）同样被削掉一个斜杠。
- 宿主允许 Session 地址带 `?host=<hostId>`（非本地执行宿主）以及任意查询参数/片段；旧解析器把它们算进路径，`suffixOf()`/`figureMediaType()` 因此认不出文件类型，`stat` 也会找错名字。
- 插件自己的测试固化了这些偏差：`absolute/tmp/a.png` 被断言为相对路径，路由与组件测试用伪造的双斜杠 `absolute//...` 充当 POSIX 绝对路径。

## Decision

- `parseFileAddress()` 按宿主语法重写：返回带 `scope` 的可辨识联合（`session` / `absolute`），Session 地址可带 `hostId`；解析路径前剥离首个 `?`/`#` 之后的后缀；逐段解码，畸形转义整条拒绝；`absolute` 作用域按 POSIX / Windows 盘符 / UNC 恢复绝对路径。
- `src/host/routes.ts` 在解析后显式拒绝带 `hostId` 的地址（`cannot annotate a file on a non-local host: …`）：本插件的路由只访问宿主本机文件系统，不能把远程宿主路径当作本地文件读写。
- `src/client/OfficeBody.tsx` 同样在调用转换前拒绝 `hostId` 地址；否则绝对路径会绕过 `seat.load` 直接进入本地 `officeKit`。
- 测试改用宿主规范地址（POSIX 绝对路径 `absolute/w/...` 而不是 `absolute//w/...`，UNC 用 `absolute//server/share/...`），覆盖 `scope`、`hostId`、查询/片段、UNC、畸形转义与路由拒绝；`tests/annotator-body.spec.tsx` 的畸形转义用例改为断言显示不支持。

## Alternatives considered

- **只修前导 `/`，保留旧查询处理**：落选。带 `?host=` 的地址仍会被拼进路径，后缀识别与 `stat` 都会出错；且无法在路由层识别非本地宿主。
- **静默忽略 `?host=` 按本地路径处理**：落选。远程宿主上的同名路径可能恰好存在于本机，读错文件并写错侧车；审批/阻断类边界按项目规范默认 fail-closed。
- **在插件内接通远程执行宿主文件访问**：落选。插件路由没有远程文件代理接缝，新增它属于改 Host/Client 契约并引入新服务依赖，超出本次修复范围。
- **直接依赖宿主的 `@deepseek-ai/dsh-util-workspace-path`**：落选。插件的两半独立构建，客户端无法解析该运行时依赖；保持纯函数实现并让测试对齐宿主语法即可。

## Consequences

- `absolute` 作用域 POSIX/UNC 地址与 `?host=` 地址的后缀识别、宿主路径解析与测试口径和宿主一致。
- 非本地执行宿主上的文件在本插件里明确不可标注（提示非本地宿主），不会误读写本机同名路径。
- 畸形百分号转义从「保留字面量」变为「拒绝地址」，界面显示不支持的文档提示；宿主本身也拒绝这类地址。

相关：[Office 相对路径修复](./2026-12-27-office-relative-path-resolution.md)、[会话目录解析](./2026-10-07-session-directory-resolution.md)。
