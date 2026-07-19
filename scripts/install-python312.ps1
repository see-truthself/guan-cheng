# Python 3.12.9 静默安装脚本
# 安装路径: E:\Python312
# 自动添加到 PATH

$installerPath = "E:\python-3.12.9-amd64.exe"
$installDir = "E:\Python312"

Write-Host "=== 开始安装 Python 3.12.9 ===" -ForegroundColor Green
Write-Host "安装路径: $installDir"
Write-Host ""

# 静默安装参数
$arguments = @(
  "/quiet",                                    # 静默模式
  "InstallAllUsers=0",                         # 仅当前用户
  "PrependPath=1",                             # 添加到 PATH
  "DefaultAllUsersTargetDir=$installDir",      # 安装目录
  "Include_pip=1",                             # 安装 pip
  "Include_test=0"                             # 不安装测试套件
)

Write-Host "正在启动安装程序..." -ForegroundColor Yellow
Start-Process $installerPath -ArgumentList $arguments -Wait

Write-Host ""
Write-Host "=== 安装完成 ===" -ForegroundColor Green
Write-Host "请重新打开终端以加载 PATH"
Write-Host "验证命令: python --version"
