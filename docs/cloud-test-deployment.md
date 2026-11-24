# AliceSIM 云端测试版

本版为账户注册后的 AI 体验服务。`ALICESIM_CLOUD=1` 才启用云端身份和额度校验；本地桌面模式保留原来的模型设置方式。

## 学生使用

打开部署地址，在右上角登录或注册。用户名为 3–24 位字母、数字或下划线，密码为 10–128 位。模型由服务器统一提供，学生无需填写接口和密钥。

每个账户每天可使用 15 次 AI 请求，问答、解释、排查、讲义、跟着做和挑战练习共用额度。北京时间 00:00 重置，不累计到次日。成功生成回答后扣除一次；模型报错、超时或返回无效结果会退还预留次数。取消页面等待后，如果服务器最终成功生成回答，仍会扣除一次。每个账户同时只能处理一个问题。

账户和额度保存在服务器。项目、接线、对话和讲义仍遵循现有本地保存逻辑；注册不代表已经提供云端工程同步。请导出完整工程包备份。此测试版暂未提供邮箱验证或自助找回密码。

首次打开且没有已保存工程时，工作区会载入 `AliceSIM_Lab` 综合实验板：双路 ADC、SSD1306 OLED、运行开关、独立红绿灯、PWM 蜂鸣器、USART2 和完整接线。默认运行滤波记录与报警例程；“项目名称 → 新建项目”还可选择同板 GPIO、双路电压表或空白工程。项目树中的 README 和 Lessons 文件夹提供操作说明。再次打开优先恢复已保存内容，默认模板不会覆盖学生工程。

页面打开后可点击“全屏开始”，将代码、电路和学习助手一起展开到全屏；Esc 或顶栏全屏按钮退出。选择“保持窗口”后会记住偏好，仍可随时从顶栏开启全屏。网页全屏需要一次用户点击，已经以独立应用打开或不支持全屏的设备不会出现该提示。

DeepSeek 官方接口使用显式关闭思考的请求参数，将输出额度留给完整的回答、标注和讲义。其他兼容接口保持原有参数。平台模型未就绪时提示学生稍后刷新，无需学生配置密钥。

## 部署布局

- Nginx 提供 `dist/web` 中的公开文件；仅允许规定的 API 转发。
- Python 服务只监听 `127.0.0.1:4173`，使用 `alicesim` 独立用户运行。
- 编译和模型构建由 `alicesim-compiler` 用户在 `127.0.0.1:4174` 处理，经网关登录校验后转发。该服务无法读取账户数据库、模型配置和 TLS 私钥，网络仅允许回环连接。
- `/opt/alicesim/current` 指向版本目录，Python 虚拟环境位于 `/opt/alicesim/venv`。
- `/var/lib/alicesim/accounts.sqlite3` 保存账户、会话哈希、每日请求和限流状态。SQLite 使用 WAL 和原子事务；备份时使用 SQLite backup API，不要只复制运行中的主文件。
- `/etc/alicesim/server.env` 保存部署参数，示例见 `deploy/server.env.example`。
- `/etc/alicesim/learning.json` 保存模型配置，格式沿用本地学习助手。目录和文件仅服务用户与管理员可读，不放入网页目录或源码包。
- `alicesim.service` 自动启动并在异常退出后重启；可通过 `journalctl -u alicesim` 查看日志。

本次测试部署使用 Debian 12 / x86_64。基础依赖为 Python 3.11、libclang 18.1.1、GNU Arm C++ 及对应标准库头文件、pypdf 和 pdfplumber。可选 SPICE 校验未启用，浏览器内的电路求解和 HAL 仿真不依赖该可选后端。

## HTTPS 与访问

测试入口为 `https://124.70.90.85/`，公网端口 443。80 端口提供证书验证和 HTTPS 重定向；4173 不开放到公网。IP 证书由 Let's Encrypt 签发，使用短有效期证书，`alicesim-cert-renew.timer` 每六小时检查续期，并在成功后重载 Nginx。

会话 Cookie 使用 Secure、HttpOnly 和 SameSite=Strict。账户及业务 POST 请求要求来自 `ALICESIM_PUBLIC_ORIGIN`。Nginx 保留 Host 并覆盖 X-Real-IP；应用仅信任回环代理传入的地址。切换域名时，应同步更新公开来源、Nginx 和证书。

服务器对登录尝试和注册进行限流（每个来源 IP 每分钟最多 12 次登录尝试，每小时最多 5 次注册尝试）。限制在后端执行。学生不能修改平台模型配置，模型测试接口也不开放给学生。

## 验证

```powershell
python -m unittest discover -s tests -p test_cloud_accounts.py
python -m unittest discover -s tests -p 'test_learning*.py'
node --test tests/*.test.js
node scripts/build-web.mjs
```

`tests/cloud-browser.cjs` 为显式启用的真实部署检查，通过 `ALICESIM_CLOUD_QA_URL` 指定地址，使用已安装的 Playwright。它创建一个独立 QA 账户并发送一次真实模型请求，验证注册、刷新、编译运行、额度扣除、退出重登和手机布局；会产生模型用量。密码仅保留在测试进程内，不写入报告。

`tests/learning-cloud-browser.cjs` 同样需要显式指定部署地址，验证完整默认工程的问答、追问、讲义和全屏交互，会创建一个 QA 账户并产生三次模型用量。`tests/workspace-display-browser.cjs` 默认访问本地 4331 端口，以浏览器验证全屏、窗口偏好、失败提示和手机尺寸；模型响应使用测试拦截，不产生模型用量。

升级时先上传并检查新版本，然后切换 `/opt/alicesim/current` 并重启 `alicesim`。账户数据库和模型配置独立保留。回滚时切回先前版本目录，数据库格式变更需另行规划。
