import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.saleo.app',
  appName: 'SALEO',
  webDir: 'client',
  bundledWebRuntime: false,
  android: { allowMixedContent: false },
};

export default config;
