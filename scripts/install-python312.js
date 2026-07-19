const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: false, slowMo: 500 });
  const context = await browser.newContext();
  const page = await context.newPage();

  // 打开 Python 安装程序
  await page.goto('file:///E:/python-3.12.9-amd64.exe');

  // 等待安装程序窗口加载
  await page.waitForTimeout(2000);

  // 1. 勾选 "Add python.exe to PATH"
  const checkbox = page.locator('text=Add python.exe to PATH');
  await checkbox.click();

  await page.waitForTimeout(500);

  // 2. 点击 "Customize installation"
  await page.click('text=Customize installation');
  await page.waitForTimeout(1000);

  // 3. 点击 Next（保持默认 Optional Features）
  await page.click('text=Next');
  await page.waitForTimeout(1000);

  // 4. 设置安装路径
  const pathInput = page.locator('input[type="text"]').last();
  await pathInput.fill('E:\\Python312');

  await page.waitForTimeout(500);

  // 5. 点击 Install
  await page.click('text=Install');
  await page.waitForTimeout(1000);

  // 6. 等待安装完成（可能需要较长时间）
  console.log('安装中...');
  await page.waitForTimeout(30000);

  // 7. 点击 Close（如果弹出完成窗口）
  try {
    await page.click('text=Close', { timeout: 5000 });
    console.log('安装完成！');
  } catch (e) {
    console.log('安装可能还在进行或已自动完成');
  }

  await browser.close();
})();
