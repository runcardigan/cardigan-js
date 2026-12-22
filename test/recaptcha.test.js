import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SITE_KEY = 'site-key';

const scripts = () => Array.from(document.head.querySelectorAll('script'));

// the script only settles once the browser reports it, which jsdom never does
const settle = (script, event) => script.dispatchEvent(new Event(event));

describe('getRecaptchaToken', () => {
  let getRecaptchaToken;

  beforeEach(async () => {
    // each test starts with no script loaded
    vi.resetModules();
    ({ getRecaptchaToken } = await import('../src/lib/recaptcha'));

    window.grecaptcha = {
      ready: vi.fn(callback => callback()),
      execute: vi.fn(() => Promise.resolve('recaptcha-token'))
    };
  });

  afterEach(() => {
    scripts().forEach(script => script.remove());
    delete window.grecaptcha;
    vi.useRealTimers();
  });

  it('loads the script for the site key', () => {
    getRecaptchaToken(SITE_KEY, 'balance_check').catch(() => {});

    expect(scripts().map(script => script.src)).toEqual(['https://www.google.com/recaptcha/api.js?render=site-key']);
  });

  it('resolves with a token for the action', async () => {
    const token = getRecaptchaToken(SITE_KEY, 'balance_check');

    settle(scripts()[0], 'load');

    await expect(token).resolves.toEqual('recaptcha-token');
    expect(window.grecaptcha.execute).toHaveBeenCalledWith(SITE_KEY, { action: 'balance_check' });
  });

  it('loads the script once, and gets a token for each call', async () => {
    const first = getRecaptchaToken(SITE_KEY, 'balance_check');
    const second = getRecaptchaToken(SITE_KEY, 'balance_check');

    settle(scripts()[0], 'load');

    await Promise.all([first, second]);
    await getRecaptchaToken(SITE_KEY, 'balance_check');

    expect(scripts()).toHaveLength(1);
    expect(window.grecaptcha.execute).toHaveBeenCalledTimes(3);
  });

  it('rejects when the script cannot be loaded, and loads it again for the next call', async () => {
    const token = getRecaptchaToken(SITE_KEY, 'balance_check');

    settle(scripts()[0], 'error');

    await expect(token).rejects.toThrow('could not be loaded');
    expect(scripts()).toHaveLength(0);

    const next = getRecaptchaToken(SITE_KEY, 'balance_check');

    settle(scripts()[0], 'load');

    await expect(next).resolves.toEqual('recaptcha-token');
  });

  it('rejects when the script stalls, and loads it again for the next call', async () => {
    vi.useFakeTimers();

    const token = getRecaptchaToken(SITE_KEY, 'balance_check');
    const rejection = expect(token).rejects.toThrow('did not respond in time');

    await vi.advanceTimersByTimeAsync(10000);
    await rejection;

    expect(scripts()).toHaveLength(0);

    const next = getRecaptchaToken(SITE_KEY, 'balance_check');

    expect(scripts()).toHaveLength(1);
    settle(scripts()[0], 'load');

    await expect(next).resolves.toEqual('recaptcha-token');
  });

  it('keeps the next load when a stalled script reports an error late', async () => {
    vi.useFakeTimers();

    const token = getRecaptchaToken(SITE_KEY, 'balance_check').catch(() => {});
    const stalled = scripts()[0];

    await vi.advanceTimersByTimeAsync(10000);
    await token;

    const next = getRecaptchaToken(SITE_KEY, 'balance_check');

    settle(stalled, 'error');
    getRecaptchaToken(SITE_KEY, 'balance_check').catch(() => {});

    expect(scripts()).toHaveLength(1);
    settle(scripts()[0], 'load');

    await expect(next).resolves.toEqual('recaptcha-token');
  });

  it('rejects when google refuses the site key', async () => {
    window.grecaptcha.execute = vi.fn(() => { throw new Error('Invalid site key or not loaded in api.js'); });

    const token = getRecaptchaToken(SITE_KEY, 'balance_check');

    settle(scripts()[0], 'load');

    await expect(token).rejects.toThrow('Invalid site key');
  });

  it('rejects when the script never becomes ready', async () => {
    vi.useFakeTimers();
    window.grecaptcha.ready = vi.fn();

    const token = getRecaptchaToken(SITE_KEY, 'balance_check');
    const rejection = expect(token).rejects.toThrow('did not respond in time');

    settle(scripts()[0], 'load');
    await vi.advanceTimersByTimeAsync(10000);

    await rejection;
  });
});
