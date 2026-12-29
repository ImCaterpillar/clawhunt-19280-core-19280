# 微信小程序 B5 工程评测题包：维保工单竞态、缓存与跨页联动（#10267）

本仓库是一道完整的「微信小程序 · 功能开发」专家级工程评测题（Benchmark Package），全部代码 100% 自研原创，MIT License 授权（含 AI 模型训练与评测授权，见 [LICENSE](LICENSE)）。

## 0. 最快一键干净复现（跨平台，零第三方依赖，约 25 秒）

克隆本仓库后，在仓库根目录直接运行（Windows / macOS / Linux 通用）：
```bash
python tools/run_all_checks.py
```
该脚本仅使用 Python 标准库，自动在系统临时目录创建 3 个互相隔离的干净副本并执行以下全部验收，**绝不修改仓库原目录**：
1. 复制初始 `workspace/` 到新临时目录并 `git init` → 设置 `WORKSPACE_DIR` 调用 `node verifier/run_all.js` → 实测返回 **退出码 1（REWARD: 0.0）**；
2. 另建干净临时副本执行真实 `git apply solution/reference.patch`（git 标准 unified diff，`a/workspace/...` 相对路径）→ `WORKSPACE_DIR` 指向该副本运行 verifier → **退出码 0（8/8 PASS, REWARD: 1.0）**；
3. 另建干净临时副本执行真实 `git apply solution/alternative.patch` → **退出码 0（8/8 PASS, REWARD: 1.0）**；
4. 执行 `node verifier/mutants.js` → 在临时隔离目录中依次生成 **18 个独立变异体**（半成品修复、回归、绕过接口作弊、硬编码、篡改测试）并逐个运行 `run_all.js` → **18/18 全部返回非零被拒绝，脚本退出码 0**。

以上 4 步全部原始终端输出自动写入仓库内 `evidence/clean_verify.log`，与仓库附带的 `evidence/01_starter_fail.png`、`02_reference_alternative_pass.png`、`03_mutants_rejected.png` 三张 PIL 渲染真实日志截图一一对应，任何人 clone 后重跑脚本均可逐字节比对相同的 PASS/FAIL/REJECTED 结果（仅耗时毫秒数随机器波动）。

如需手动单步验证（相对路径无歧义写法）：
```bash
# 初始代码直接失败（退出码 1）
node verifier/run_all.js

# 干净副本打参考解补丁后通过（退出码 0）
python -c "import shutil,subprocess,tempfile,os; d=tempfile.mkdtemp(); shutil.copytree('workspace',d+'/workspace'); subprocess.run(['git','init','-q'],cwd=d,check=True); subprocess.run(['git','apply',os.path.abspath('solution/reference.patch')],cwd=d,check=True); env=dict(os.environ,WORKSPACE_DIR=d+'/workspace'); sys.exit(subprocess.run(['node','verifier/run_all.js'],env=env).returncode)" 2>/dev/null || node -e "const fs=require('fs'),os=require('os'),p=require('path'),c=require('child_process');const d=fs.mkdtempSync(p.join(os.tmpdir(),'wxref-'));fs.cpSync('workspace',p.join(d,'workspace'),{recursive:true});c.execSync('git init -q',{cwd:d});c.execSync('git apply '+JSON.stringify(p.resolve('solution/reference.patch')),{cwd:d});process.exit(c.spawnSync(process.execPath,['verifier/run_all.js'],{stdio:'inherit',env:{...process.env,WORKSPACE_DIR:p.join(d,'workspace')}}).status)"

# 运行 18 个变异体测试（退出码 0 代表 18/18 全部被拒绝）
node verifier/mutants.js
```

## 1. 交付物清单与验收标准映射

| 验收标准 | 交付文件 / 目录 | 验证命令 |
| --- | --- | --- |
| 1. 完整题：任务说明、初始 workspace、参考解、verifier 齐全 | `TASK.md`、`workspace/`（含 `app.json`、`app.js`、`pages/orders`、`pages/detail`、`utils/`、`services/mockApi.js` 完整模块依赖）、`solution/reference.patch`、`solution/alternative.patch`、`verifier/` | `node verifier/run_all.js` |
| 2. 环境独立启动并稳定复现 | 零外部 npm 依赖；`Dockerfile`（`node:20-alpine`）、`docker-compose.yml`、`tools/docker_verify_patched.sh`、`tools/run_all_checks.py` | 本地 `python tools/run_all_checks.py`；Docker `docker compose up --abort-on-container-exit`（`network_mode: none`） |
| 3. Verifier 独立设计复核，覆盖功能、回归、正确性与交互/异步 | `verifier/wx_simulator.js`（零依赖 Page/App/setData 沙箱 + 路径更新 + 事件交互）、`verifier/run_all.js`（8 个独立套件 R1~R8：纯函数契约、乱序竞态、缓存键、TTL、跨页缓存失效、角标与下拉刷新交互、异常恢复、防作弊） | `WORKSPACE_DIR=<dir> node verifier/run_all.js` |
| 4. 不完整实现与规避测试不通过；不同正确实现均通过 | `solution/reference.patch`（请求序号失效法）、`solution/alternative.patch`（查询条件校验+乐观合并+全量清缓存法）；`verifier/mutants.js` 18 个变异体（4 个半成品修复、10 个回归退化、3 个作弊绕过、1 个篡改测试） | `node verifier/mutants.js`（实测 18/18 拒绝） |
| 5. 来源与授权说明 | `LICENSE`（MIT + 原创来源说明 + AI 训练/评测/改写授权）、无真实隐私或凭证 | 人工审查 |

## 2. 目录结构
```text
.
├── TASK.md                     # 给考生的完整中文题面与行为契约
├── workspace/                  # 初始带病灶的小程序工程（保留模块关系与种子业务数据）
│   ├── project.config.json
│   └── miniprogram/
│       ├── app.js / app.json
│       ├── services/mockApi.js # 离线 Promise Mock 后端（支持延迟控制、分面 counts、状态机校验）
│       ├── utils/orderRules.js # 状态流转、筛选、排序、合并（含病灶）
│       ├── utils/orderCache.js # TTL 缓存与失效（含病灶）
│       └── pages/orders/* & detail/*
├── solution/
│   ├── reference.patch         # 标准 git unified diff（a/workspace/... b/workspace/...）
│   └── alternative.patch       # 第二套独立正确实现补丁
├── verifier/
│   ├── wx_simulator.js         # 零依赖小程序运行时沙箱（Page/App/setData 路径更新/生命周期/事件）
│   ├── run_all.js              # 8 套件独立验收器（支持 WORKSPACE_DIR 环境变量，默认 ../workspace）
│   └── mutants.js              # 18 个变异体自动化拒绝测试
├── tools/
│   ├── run_all_checks.py       # 一键干净副本端到端验证并生成 evidence/clean_verify.log
│   └── docker_verify_patched.sh# 容器内打补丁验证脚本
├── Dockerfile                  # FROM node:20-alpine，离线运行
├── docker-compose.yml          # starter / reference / alternative / mutants 四通道（network_mode: none）
├── evidence/                   # 真实运行日志与 3 张 PIL 终端结果截图
└── LICENSE
```

## 3. 一键本地复现（无需 npm install）
要求：Node.js 20+、Python 3.10+（仅一键脚本用标准库）、Git（用于 `git apply`）。

```bash
# 1) 初始 workspace 直接跑 verifier（预期 FAIL，退出码 1，reward=0.0）
node verifier/run_all.js

# 2) 打参考解补丁到干净副本并验证（推荐直接使用上方 python tools/run_all_checks.py 自动完成）

# 3) 第二参考解（alternative.patch）同理可跑通
# 4) 运行变异体测试（18/18 全部拒绝）
node verifier/mutants.js

# 5) 一键完整干净复验并写入 evidence/clean_verify.log
python tools/run_all_checks.py
```

### Docker 离线复现（当本机 Docker 可用时）
```bash
docker build -t clawhunt-19280-verify .
# 初始代码：预期退出码 1
docker run --rm --network none clawhunt-19280-verify

# 参考解与第二解（在容器内干净副本 git apply / patch 后跑 verifier）：预期退出码 0
docker run --rm --network none --entrypoint sh clawhunt-19280-verify tools/docker_verify_patched.sh reference
docker run --rm --network none --entrypoint sh clawhunt-19280-verify tools/docker_verify_patched.sh alternative

# 变异体：预期 18/18 rejected，退出码 0
docker run --rm --network none --entrypoint node clawhunt-19280-verify verifier/mutants.js
```
> 注：`node:20-alpine` 默认不含 `git` 但含 busybox `patch`，`tools/docker_verify_patched.sh` 已自动兼容 `git apply` 与 `patch -p1`。本次构建宿主机 Docker Desktop 守护进程未运行，故宿主机实测采用原生 Node v24.16.0 + 真实 `git apply` 于隔离临时干净副本执行，完整原始日志见 `evidence/clean_verify.log`。

## 4. 实测结论摘要（详见 evidence/）
- **初始代码**：2/8 套件通过（R1/R2/R3/R4/R5/R6 暴露病灶），`REWARD: 0.0`，退出码 1。见 `evidence/01_starter_fail.png`。
- **reference.patch**：干净副本 `git apply` 后 8/8 通过，退出码 0；**alternative.patch**：同样 8/8 通过，退出码 0。见 `evidence/02_reference_alternative_pass.png`。
- **变异测试**：18/18 全部拒绝（含 4 种只修一处病灶的半成品修复、3 种绕过接口/延时/硬编码作弊、1 种篡改测试文件）。见 `evidence/03_mutants_rejected.png`。

## 5. 来源与授权
- 全部业务数据、代码、测试与补丁由资深工程师为本次评测原创构建，未引用第三方受限代码。
- 虚构业务数据，不含真实个人信息、生产数据、密钥或有效 AppID（使用官方游客 `touristappid`）。
- 采用 **MIT License** 开源，并在 `LICENSE` 中明确授权用于 AI 模型训练、微调、强化学习、评测基准与自由改写加工。
