const SCRIPT_URL = 'https://www.google.com/recaptcha/api.js';

// How long to wait for Google's script to load and hand back a token. A browser that blocks
// either of the script's two requests never calls back, and the caller's form would wait forever.
const TIMEOUT = 10000;

export const RECAPTCHA_ACTION_BALANCE_CHECK = 'balance_check';

// One load per site key, started by the first call that needs a token.
const loads = {};

const loadScript = (siteKey) => {
  if(!loads[siteKey]) {
    loads[siteKey] = new Promise((resolve, reject) => {
      const script = document.createElement('script');

      script.src = `${SCRIPT_URL}?render=${encodeURIComponent(siteKey)}`;
      script.async = true;

      script.addEventListener('load', () => resolve());
      script.addEventListener('error', () => {
        // forget the failed load, so that the next call tries again
        delete loads[siteKey];
        script.remove();

        reject(new Error('The reCAPTCHA script could not be loaded.'));
      });

      document.head.appendChild(script);
    });
  }

  return loads[siteKey];
};

const execute = async (siteKey, action) => {
  await loadScript(siteKey);

  const { grecaptcha } = window;

  await new Promise(resolve => grecaptcha.ready(resolve));

  return grecaptcha.execute(siteKey, { action });
};

// Resolve with a reCAPTCHA token for the given action, minted under the given score-based (v3)
// site key. Google verifies a token once, and for two minutes after it was minted, so get one for
// each request. Rejects when the script cannot be loaded or gives no token in time.
export const getRecaptchaToken = (siteKey, action) => {
  let timer;

  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('reCAPTCHA did not respond in time.')), TIMEOUT);
  });

  return Promise.race([execute(siteKey, action), timeout]).finally(() => clearTimeout(timer));
};
