# 时光贴 TimeTap · 每日日签

一个极简的「每日一签」生成网站：内置两个**可扩充素材库**（图片背景库、文字素材库），每天自动将一张背景图与一段文字合成为一张带当天日期的日签卡片——竖版 3:4、宋体大字、关键词色块高亮与下划线强调、左上英文星期、右上中文日期、底部英文手写注脚。

**线上地址：https://tr.hijoe.net**

## 功能

### 每日日签
- 按 `(日期, 换一换次数)` 确定性随机选取背景与文案，当天内容全天稳定，跨设备访问同一张
- 首次访问自动生成并落盘缓存，往期卡片按需生成；往期日签一经生成即冻结，不随素材增删改写
- 一键下载 1080×1440 JPG；「换一换」在同日内重选素材组合；日期角标可显隐
- 1:1 分享版卡片（适配微信朋友圈比例），带随日期轮换的篆书印章落款
- 往期回顾：按月分组网格浏览历史日签，点击放大、下载

### 背景素材库（可扩充）
- 拖拽/选择多图上传（JPG/PNG/WebP，前端先行压缩、逐张提交，服务端转 JPEG 入库）
- 内置 16 张程序生成的水彩质感预设背景，可随时删除
- 每张背景可自选文字配色方案（自动取色 / 手动指定），也可「设为今日」直接指定当日背景

### 文字素材库（可扩充）
- 新增/编辑/删除文案，可配英文手写注脚；今日在用的文案自动置顶并标记
- 支持轻量标记语法：`【关键词】` 色块高亮、`~~下划线~~` 强调、空行分段；首尾空行保留为排版呼吸空隙
- 实时预览格式化效果与字数统计
- 季节标注（春/夏/秋/冬/不限）：当季文案在每日抽签时被优先选中，未标注的四季皆可
- 可「设为今日」直接指定当日文案

### 素材规模
- 种子文案 **95 条**（含春夏秋冬季节包与英文注脚），预设背景 **16 张**，以 `src/lib/seed.ts` 为准
- 新增种子文案后，缺失项会自动同步补入存量库；被删除过的预设素材不会复活，用户自加/改过的素材不受影响

## 技术实现

- **框架**：Next.js 16（App Router）+ TypeScript + Tailwind CSS 4 + shadcn/ui
- **合成引擎**：fontkit 精确字形测量排版（避头尾、标点悬挂、字号自适应收缩）→ 逐字形 SVG 路径（**不依赖系统字体，云端渲染结果与本地完全一致**）→ sharp 合成输出
- **数据**：Prisma + **Neon Postgres**（生产）；背景图片与已生成日签图均以二进制（BYTEA）直接入库，跨实例、跨冷启动持久有效。本地开发可用 SQLite（`prisma/schema.prisma`），生产使用 PostgreSQL（`prisma/schema.postgres.prisma`，postinstall 按环境自动选择）；冷启动时 `ensureSchema()` 幂等自举建表/补列
- **字体**：宋体（Noto Serif SC）、文楷（LXGW WenKai）与篆书印章子集随仓库打包于 `assets/fonts/`，授权说明见 `assets/fonts/LICENSES.md`
- **写接口保护**：新增/编辑/删除素材、上传、换签等写操作需管理口令 `ADMIN_TOKEN`（见下）；只读接口公开，方便分享

## 本地开发

```bash
bun install            # 安装依赖（postinstall 自动执行 prisma generate）
cp .env.example .env   # 配置 DATABASE_URL（本地默认指向 db/custom.db）
bun run db:push        # 初始化数据库表结构
bun run dev            # 开发模式 http://localhost:3000
```

首次访问时自动注入初始素材（16 张水彩背景 + 95 条种子文案），图片与文案直接写入数据库。

环境变量：

- `DATABASE_URL`：数据库连接串。本地为 SQLite 文件；生产由 Neon 集成注入。
- `ADMIN_TOKEN`：管理口令，保护全部写接口。**生产必填**（未设置时写接口拒绝服务）；本地开发可不设，不设时本地写接口不校验。页面首次执行写操作时会要求输入并记住口令。

常用命令：

```bash
bun test               # 单元测试（bun 内置 test runner，tests/ 目录）
bun run typecheck      # tsc --noEmit
bun run lint           # eslint
bash scripts/verify-e2e.sh   # 冒烟验证：临时隔离数据库起 dev server 并断言核心接口
```

## 部署说明（Vercel + Neon）

仓库已绑定 Vercel Git 自动部署：推送 `main` 即自动构建上线（生产域名 tr.hijoe.net）。

1. **数据库**：在 Vercel 项目中创建/关联 Storage → Neon（Postgres）。集成会把 `DATABASE_URL`、`POSTGRES_PRISMA_URL` 等环境变量自动注入运行时；应用冷启动时通过 `ensureSchema()` 幂等自举建表，并播种/同步初始素材（种子使用固定主键，并发冷启动不会重复）。
2. **管理口令**：在 Vercel 项目环境变量中手动设置 `ADMIN_TOKEN`（强口令），否则线上写接口不可用。
3. **构建**：postinstall 检测 Vercel 环境后以 `prisma/schema.postgres.prisma` 生成 Prisma Client；字体文件经 `outputFileTracingIncludes` 追踪进 API 函数。
4. **上传**：前端先行压缩（长边 ≤1920、JPEG 0.85）并逐张提交，符合 Serverless 请求体限制。
5. **持久化**：所有素材、每日记录与合成图片均在 Postgres 中持久保存；删除实例/冷启动不会丢失任何数据。
