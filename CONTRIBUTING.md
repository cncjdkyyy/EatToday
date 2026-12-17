# 今天吃啥 · 小组 Git 协作

Git 在每台电脑上记录修改。GitHub 保存共享仓库。commit 只在本地保存一个版本，push 才会发到远程。pull 从远程取回更新。每人使用自己的账号，禁止共用密码或令牌。

## 负责人首次配置

在 GitHub 新建私有仓库 EatToday，保持为空，不勾选 README、许可证或 .gitignore。仅当本地还没有 origin 时执行下面的 remote add。示例地址按实际仓库替换。

```powershell
git remote -v
git remote add origin https://github.com/cncjdkyyy/EatToday.git
git push -u origin main
```

在仓库 Settings → Collaborators 中添加同学的 GitHub 用户名。组员接受邀请后再克隆。项目负责人已有本地 Git 仓库，不用重新克隆。请先在网页确认仓库地址、私有状态和文件范围，再邀请其他人。

## 每位组员只需做一次

安装 Git 和 Python，在空的上级目录打开 PowerShell。将下面的姓名、邮箱替换为自己的 GitHub 名称与 GitHub 邮箱设置中提供的 noreply 地址。首次访问私有仓库可能提示浏览器登录。

```powershell
git clone https://github.com/cncjdkyyy/EatToday.git
cd EatToday
git config user.name "自己的名字"
git config user.email "自己的邮箱"
git remote -v
```

按 README 建立个人虚拟环境。数据库和测试账号各自独立。需要演示同一间房时，两台客户端必须连同一个后端。

## 每做一个任务都新建分支

例如修改推荐页。先在群里分工，避免两个人同时改同一段。分支名换成自己的任务名。

```powershell
git status
git switch main
git pull --ff-only
git switch -c feature/recommend-page
```

修改并测试后，只添加本次涉及的文件。第二条命令只显示已跟踪文件的改动，新文件先 add 再看暂存区。

```powershell
git status --short
git diff
git add backend/site/app.js backend/site/style.css
git diff --cached
git commit -m "优化推荐页的忌口提示"
git push -u origin feature/recommend-page
```

打开 GitHub 仓库，点 Compare & pull request，目标选 main，写明改了什么、如何测试以及未验证的部分。请另一位同学检查，确认后点 Squash and merge。继续修改同一请求时，在原分支提交后直接 git push。合并完运行以下命令，下次从更新后的 main 建新分支。

```powershell
git switch main
git pull --ff-only
```

## 常见问题

- git status 显示还有未提交的内容时，先在自己的分支提交，或用 git stash push -u 暂存，回到原分支后 git stash pop。
- 加错文件用 git restore --staged 文件路径，保留本地内容。删除已跟踪文件用 git rm 文件路径。只取消跟踪用 git rm --cached 文件路径。
- 当前功能分支落后时，先提交自己的修改，再执行 git fetch origin 和 git merge origin/main。冲突文件里保留正确内容并删除冲突标记，复测后 git add、git commit、git push。想放弃本次合并可执行 git merge --abort。
- 不要强推 main，也不要用 git reset --hard 解决冲突。误传密码应立即更换，事后删除文件仍会保留历史记录。
- 不上传 .venv、.local、数据库文件、真实账号、签名证书及调试日志。提交前检查 git diff --cached --stat。Word 文档无法像代码一样自动合并，请指定一人汇总。
