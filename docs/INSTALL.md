# 安装

dsh-annotator 是一个标准的 DeepSeek Harness（DSH）第三方插件包，包含 Host 半（`lib/index.js`）与 Client 半（`lib/client.js`、`lib/client.pdf.js`）。装进 DSH profile 后，它会接管图片、SVG、PDF、HTML 与 Office（doc/docx/ppt/pptx）文档的默认预览，并在右侧栏提供标注画布。

## 前置要求

本机已安装可运行的 DSH，Node 版本满足 `^22.19.0 || >=24.0.0`，包管理使用 `pnpm@11.7.0`。Office 文档的预览依赖宿主提供的 `officeKit` 转换命名空间；没有它时其他文档类型不受影响。

DSH 的 profile 位于 `$DSH_HOME/profiles/<profile>/`，常见的 Web profile 名是 `web`。下面的命令里把 `<profile>` 换成你实际使用的 profile 名。

## 复制这段提示词发给智能体

复制下面这段话，发给你的编程智能体。它会定位 DSH profile、在 npm / GitHub Release / 本地构建三条路径里选择可用的一种完成安装，并实际验证插件可用；不需要用户自己敲命令。

```text
请把 GitHub 仓库 https://github.com/xujian519/dsh-annotator 安装成我的 DeepSeek Harness（DSH）插件，并实际验证它能用。

1. 先确认本机已安装 DSH、Node 满足 ^22.19.0 || >=24.0.0，并找到我的 DSH profile 目录；修改前备份该目录下的 package.json。
2. 按以下顺序尝试安装，前一种失败再用下一种：
   - npm：dsh plugin --profile <profile> add @xujian519/dsh-annotator
   - GitHub Release：dsh plugin --profile <profile> add https://github.com/xujian519/dsh-annotator/releases/download/v0.1.0/xujian519-dsh-annotator-0.1.0.tgz
   - 本地构建：git clone https://github.com/xujian519/dsh-annotator.git && cd dsh-annotator && pnpm install && pnpm run build，然后 dsh plugin --profile <profile> add link:$PWD
3. 如果当前环境没有 dsh 命令，就手动把依赖写进 profile 的 package.json 的 dependencies，并把 "@xujian519/dsh-annotator" 加进 dsh.profile.bundles，再在 profile 目录执行 pnpm install。
4. 重启 DSH 宿主进程（首次安装或改 Host 半后必须重启；只改 Client 半刷新页面即可）。
5. 验证：在 DSH 里打开一张图片或 PDF，确认右侧栏出现「标注」按钮，画一条标注并点「仅保存」，确认文档旁出现 .annot.json 文件。失败就把执行的命令和完整报错发给我。
```

## 三种安装方式

### 方式一：npm 公开包

```sh
dsh plugin --profile <profile> add @xujian519/dsh-annotator
```

这会安装包并把 `@xujian519/dsh-annotator` 自动加入 `dsh.profile.bundles`。等价的手动写法是在 profile 的 `package.json` 中写入：

```jsonc
{
  "dependencies": { "@xujian519/dsh-annotator": "^0.1.0" },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@xujian519/dsh-annotator"]
    }
  }
}
```

然后在 profile 目录里执行 `pnpm install`。

### 方式二：GitHub Release 构建包

Release 里附带已经构建好的 npm 包 tarball，安装时不需要本机编译：

```sh
dsh plugin --profile <profile> add https://github.com/xujian519/dsh-annotator/releases/download/v0.1.0/xujian519-dsh-annotator-0.1.0.tgz
```

这个 tarball 包含 `lib/index.js`、`lib/client.js`、`lib/client.pdf.js` 与 `cordis.patch.yml`。如果后续版本号变化，把 URL 中的 `v0.1.0` 与文件名里的版本号一起替换。

### 方式三：本地 clone 后构建

```sh
git clone https://github.com/xujian519/dsh-annotator.git
cd dsh-annotator
pnpm install
pnpm run build
dsh plugin --profile <profile> add link:/绝对路径/dsh-annotator
```

`pnpm run build` 会生成 `lib/index.js` 与 `lib/client.js`、`lib/client.pdf.js`；仓库不跟踪 `lib/`，所以本地路线必须先构建。也可以手动在 profile 的 `dependencies` 里写 `"@xujian519/dsh-annotator": "link:/绝对路径/dsh-annotator"`，并把 `@xujian519/dsh-annotator` 加进 `dsh.profile.bundles`，再执行 `pnpm install`。

## 重启与验证

**首次安装或改动 Host 半后必须重启 DSH 宿主进程**：Node 会缓存已导入的插件模块，运行中的进程不会重新导入它；只改 Client 半时刷新页面即可。

重启后打开任意图片、SVG、PDF、HTML 或 Office 文档，右侧栏工具栏应出现「标注」按钮；画一条标注并点「仅保存」，文档旁边会出现 `<文件名>.annot.json`（PDF 与 Office 另生成 `.annotated.pdf`）。开发者可以用仓库内的真浏览器验证技能复跑完整链路：

```sh
.agents/skills/verify-dsh-annotator/scripts/launch.sh <run-id>
/opt/homebrew/bin/python3.11 .agents/skills/verify-dsh-annotator/scripts/drive.py <run-id> --scenario smoke
```

## 常见问题

- **装上了但页面没变化**：确认 profile 的 `dsh.profile.bundles` 里有 `@xujian519/dsh-annotator`，然后重启宿主进程。
- **Office 预览提示转换服务不可用**：当前宿主没有提供 `remote:officeKit`；其他文档类型照常工作，可在查看器下拉里切回内置预览。
- **本地路线构建失败**：确认 Node 与 pnpm 版本满足前置要求，并在仓库目录执行过 `pnpm install`。
- **npm 安装到了别的包**：npm 上的无作用域包名 `dsh-annotator` 属于另一个项目，请确认安装的是 `@xujian519/dsh-annotator`。
