# 审查视频 Skill (`app-review-video`)

这是一个可复用的 **App Review 审核视频审查与合成 Agent Skill**（适用于 Antigravity、Claude Code、Codex 等支持 `SKILL.md` 的 AI 编程助手）。

它把一套在真实 iOS App 提审中跑通、验证过的审核视频流程沉淀为标准规范与参数化脚本，避免漏拍审核红线、隐私误漏和顶部文字过小看不清的问题。

## 核心工作流

1. **读取 PRD 与权限声明 → 输出《必拍功能清单》**：扫描 PRD、`Info.plist` / 权限声明、`UIBackgroundModes` 与 `.storekit`，按 **P0（审核红线）/ P1 / P2** 分级列出必拍项。
2. **逐帧分析用户提交的视频**：生成 1fps 网格联系表，逐项判定覆盖度并排查隐私露出（相册缩略图）、语言混杂、错币种、截断、导航栏重叠与长停顿。
3. **补齐硬闸门**：**不够用或存在 P0 缺失/隐私硬伤时必须先停下来找用户**，给出补齐选项（真机补录 / 隔离模拟器补录 / 明确豁免），满足全部条件后再开剪。
4. **精确裁剪与章节编排**：按精确秒数剔除瑕疵片段，副标题严格收成单行（无孤字换行）。
5. **顶部固定磨砂渐变遮罩 + 可调大字号合成**：实时高斯模糊 + 深色渐隐遮罩 + 顶部固定章节文字，默认 **`large`（2× 大字号可读预设）**，支持一键切换预设或覆盖高度/字号/强调色。
6. **无死锁分段合成与 QA 复核**：按章节独立合成后无损拼接（`H.264 High / 30fps / yuv420p / +faststart`），自动输出代表帧 QA 网格图，复核通过后规范交付。

## 目录结构

- `SKILL.md` — 六阶段主流程与硬闸门规范
- `references/overlay-spec-and-checklist.md` — 四档遮罩/字号预设表（`compact` / `standard` / `large` / `xlarge`）、必拍清单与缺口汇报模板、JSON 示例
- `scripts/render_chapter_plates.mjs` — 参数化无头 Chrome / Playwright 透明 PNG 遮罩与文字板渲染脚本
- `scripts/compose_review_video.py` — 参数化无死锁 ffmpeg 分段合成脚本（含 `--qa-grid` 抽帧拼图）

## 环境依赖

- `ffmpeg` / `ffprobe`
- Node.js + `playwright-core`（或 `playwright`）与本地 Chrome / Chromium
- Python 3（仅标准库）

## 快速调用

```bash
# 1. 渲染顶部磨砂遮罩与分章节文字图层（默认 large = 2× 大字号）
node scripts/render_chapter_plates.mjs \
  --config chapters.json \
  --out plates \
  --preset large \
  --accent "#D8FF2E"

# 2. 按章节分段合成最终视频并生成抽帧 QA 网格
python3 scripts/compose_review_video.py \
  --plan plan.json \
  --plates plates \
  --out output.mp4 \
  --preset large \
  --qa-grid qa_grid.jpg
```
