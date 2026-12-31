# 字体授权说明

本目录（及 `src/app/fonts/` 中的同名字体）随仓库打包三款字体，供服务端日签合成
（`src/lib/fonts.ts`）与网页排版（`src/app/layout.tsx`）使用。此文件记录各自的
授权状态；许可证全文以官方来源为准，此处不转载全文。

## Noto Serif SC SemiBold（`NotoSerifSC-SemiBold.ttf`）

- 用途：日签正文/日期合成、网页宋体排版。
- 授权：**SIL Open Font License 1.1（OFL-1.1）**，允许使用、修改与再分发
  （含随软件打包），条件为保留版权与许可声明、不得单独出售字体本身。
- 官方来源：Google Fonts / Noto 字体项目（github.com/notofonts）。

## LXGW WenKai 霞鹜文楷 Regular（`LXGWWenKai-Regular.ttf`）

- 用途：日签底部英文手写注脚合成。
- 授权：**SIL Open Font License 1.1（OFL-1.1）**，条款同上。
- 官方来源：github.com/lxgw/LxgwWenKai。

## 崇羲篆體子集（`ZhuanShuSeal-subset.ttf`，约 22KB）

- 用途：随日期轮换的篆书印章单字（14 字子集：時光貼日籤墨紙山水雲平安喜樂）。
- 授权状态：**待确认**。字体内嵌版权信息为
  "Typeface © Academia Sinica. 2022. All Rights Reserved"（中央研究院），
  本仓库内没有随附的授权文本，子集化与公开再分发的依据尚未核实。
- 风险提示：在确认授权前，公开仓库分发此子集存在版权风险；如无法确认，
  应替换为授权明确的篆书字体子集，或将该文件移出公开仓库。
