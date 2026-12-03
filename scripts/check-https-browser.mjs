import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  try {
    const response = await page.goto('https://192.168.0.5:18082/', { timeout: 10000 });
    console.log(`Browser HTTPS response: ${response.status()}`);
  } catch (error) { console.log(`Browser HTTPS error: ${error.message.split('\n')[0]}`); }
  await page.close();
  const trusted = await browser.newPage({ ignoreHTTPSErrors: true });
  try {
    const response = await trusted.goto('https://192.168.0.5:18082/', { timeout: 10000 });
    console.log(`Ignoring certificate errors: ${response.status()}`);
  } catch (error) { console.log(`Network error: ${error.message.split('\n')[0]}`); }
} finally { await browser.close(); }
