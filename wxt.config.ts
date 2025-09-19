import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Robinhood Long-Term Calculator',
    description: 'Calculate long-term capital gains for tax optimization on Robinhood',
    permissions: ['tabs', 'scripting', 'activeTab'],
    host_permissions: [
      'https://robinhood.com/*',
      'https://*.robinhood.com/*'
    ]
  }
});
