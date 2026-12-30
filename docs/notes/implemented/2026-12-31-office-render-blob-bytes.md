# Note: 适配新版 DSH 客户端把 officeKit.render 字节解码为 Blob

Status: implemented

## Problem

修好 `location` 契约后，桌面端 DSH 0.4.1-alpha.1 能完成转换并回传 `missingFonts`（界面已显示缺字体提示），但随后 PDF 正文报：

```
打开 PDF 失败：The PDF file is empty, i.e. its size is zero bytes.
```

新版 DSH 客户端的 typert 远程结果把 `Uint8Array` 字段解码为 `Blob`（生成的 remote-client schema 为 `data: z.instanceof(Blob)`），而本插件 `OfficeBody` 仍执行 `new Uint8Array(result.value.data)`。对 `Blob` 调用 `new Uint8Array(blob)` 会得到长度为 0 的数组，于是后续 PDF 解析拿到 0 字节。旧宿主（0.4.0 及更早）返回的是 `Uint8Array`。

前序修复见 [2026-12-30 officeKit.render location 契约](./2026-12-30-office-render-location-contract.md)。

## Decision

- `src/client/office-remote.ts` 的 `OfficeRenderedBytes.data` 声明为 `Uint8Array<ArrayBuffer> | Blob`，如实描述两代宿主的返回形态。
- `src/client/OfficeBody.tsx` 在转换成功分支按运行时类型取字节：`Blob` 走 `await raw.arrayBuffer()`，`Uint8Array` 走 `new Uint8Array(raw)` 复制；后续 SHA-256 与 `content: { kind: 'bytes', data }` 管线不变。
- 单测用 Node `Blob`（带 `arrayBuffer()`，jsdom 自带 `Blob` 没有该方法）覆盖 `Blob` 分支，原有 `Uint8Array` 用例覆盖另一条分支。

## Alternatives considered

- **在 `office-remote` 里先归一化成 `Uint8Array` 再交给正文**：同样可行，但会让 `createOfficeRender` 对旧宿主也复制/重建整个结果对象，并改变已有测试断言的结果身份；在唯一的字节消费者 `OfficeBody` 处处理更小且更贴近现有管线。
- **用 `raw instanceof Uint8Array` 判断**：能避开 jsdom `Blob` 缺方法的问题，但类型上 `Blob` 才是另一支，按 `instanceof Blob` 分支更直观；测试里替换全局 `Blob` 即可覆盖真实 `Blob` 路径。
- **把 `data` 转成 `ArrayBuffer` 放进渲染内容**：`DocumentSeat` 与 PDF 分块都约定 `Uint8Array`，先转 `Uint8Array` 最小改动。

## Consequences

- 桌面端 Office 预览拿到完整 PDF 字节，缺字体提示照常显示（属于转换事实，不再伴随 0 字节错误）。
- 仍兼容旧宿主返回的 `Uint8Array`；未改动 PDF 正文、侧车与消息格式。
- 验证：`pnpm run check` 全绿（每文件四项覆盖率 100%）；`pnpm run build` 通过。真浏览器验收仍以本地 0.4.0-rc.1 宿主跑旧分支；新宿主 `Blob` 分支由带 `arrayBuffer()` 的真实 `Blob` 单测覆盖，未在桌面端实机重跑。
