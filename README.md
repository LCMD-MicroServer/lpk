# LPK

收集并展示公开的 LPK v1/v2 项目，在浏览器中打包下载。

协议：[MIT](LICENSE)。

## 致谢

感谢 [懒猫云开发文档](https://developer.lazycat.cloud/) 与 [lzc-cli](https://www.npmjs.com/package/@lazycatcloud/lzc-cli) 提供格式参考、[fzakaria/omniflake](https://github.com/fzakaria/omniflake) 启发索引设计、[懒猫应用商店](https://lazycat.cloud/appstore) 提供界面参考，以及所有公开 LPK 项目的作者。

支持标准根目录项目：v1 从 lzc-manifest.yml 读取元数据并生成 ZIP；v2 从 package.yml 读取元数据并生成 TAR。两者都保留 content.tar、图标和支持的部署配置。依赖构建脚本、内嵌镜像或自定义清单路径的项目暂不收录。

搜索支持名称、包 ID、仓库、作者和描述，多关键词取交集。列表每批显示 36 项，图标与统计页面按需加载，Wasm 仅在下载时加载。发布构建会将完整打包信息拆分成按需加载的应用详情。

构建静态站点：`node tools/site.mjs dist`，再将编译好的 browser_lpk.wasm 放入 dist。生成首页预渲染、完整分页目录、canonical、结构化数据、sitemap.xml 和 robots.txt。自定义部署地址通过 `LPK_SITE_URL` 设置（须带站点子路径）。

更新索引需设置 GH_TOKEN 或 GITHUB_TOKEN，并运行 `node tools/catalog.mjs web/catalog.json`。GitHub Actions 每天自动更新；手动运行工作流会进行完整搜索。
