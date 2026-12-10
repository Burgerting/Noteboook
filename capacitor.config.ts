import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.eating.syncapp',
  appName: 'JunHouse',
  webDir: 'dist',
  server: {
    url: 'https://burgerting.github.io/Noteboook/',
    cleartext: false
  }
};

export default config;
