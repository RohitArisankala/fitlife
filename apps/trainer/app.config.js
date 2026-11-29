// Adds the Firebase config for push notifications when google-services.json is present.
// Without it the app still builds; push stays off and the in-app inbox is used.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const file = path.join(__dirname, 'google-services.json');
  if (!fs.existsSync(file)) return config;
  return { ...config, android: { ...config.android, googleServicesFile: './google-services.json' } };
};
