# dsh-exim

## 项目约定

- 用户确认需求或调整决策后，同步更新[中文需求](docs/requirements.zh.md)和[英文需求](docs/requirements.md)。将待讨论的方案标为待定。

- 将 dsh-exim 作为独立插件开发，通过官方 IM 插件提供的服务实现扩展。不得修改 DSH 或官方 IM 插件的源码。
- 项目文档使用中文和英文，更新时保持两种语言的内容一致。
- 项目采用 [MIT 许可协议](LICENSE)，版权署名为 Zhu Bohan。
- 开发与发布遵循全局 AGENTS.md。基于最新的 `dev` 创建工作分支，向 `dev` 提交 PR。`main` 为稳定分支。
- AWS 上的 DSH Web 实例（3080）是本插件的 `dev` 试用环境。该实例还承载其他插件，重启前须取得授权。

## Project conventions

- Record confirmed decisions and revisions in the [Chinese](docs/requirements.zh.md) and [English](docs/requirements.md) requirements. Mark open proposals as undecided.

- Develop dsh-exim as an independent plugin using the services of the official IM plugin. Do not modify the source code of DSH or its official IM plugin.
- Maintain project documentation in Chinese and English. Keep both versions in sync.
- Use the [MIT License](LICENSE) with Zhu Bohan as the copyright holder.
- Follow the global AGENTS.md for development and releases. Branch from the latest `dev` and target `dev` in pull requests. The stable branch is `main`.
- The AWS DSH Web instance on port 3080 follows `dev` for this plugin. It also hosts other plugins. Obtain authorization before restarting it.
