import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../src/lib/api_client';
import { getRecaptchaToken } from '../src/lib/recaptcha';

vi.mock('../src/lib/recaptcha', () => ({
  RECAPTCHA_ACTION_BALANCE_CHECK: 'balance_check',
  getRecaptchaToken: vi.fn()
}));

const V1 = 'https://app.runcardigan.com/api/v1';
const V2 = 'https://app.runcardigan.com/api/v2';

const CONTEXT = { currency: 'CAD', locale: 'en' };
const CARD = { number: '84142498040559305028', pin: '8521' };
const BALANCE = { card: { currency: 'CAD', balance: '100.0', balance_formatted: '$100' } };

const respondWith = (status, json) => {
  fetch.mockResolvedValue({ status, json: () => Promise.resolve(json) });
};

// the url and the options of the one request the client made
const request = () => {
  expect(fetch).toHaveBeenCalledTimes(1);

  const [url, { headers, body, method }] = fetch.mock.calls[0];

  return { url, headers, body: body && JSON.parse(body), method };
};

const callbacks = () => ({ onSuccess: vi.fn(), onError: vi.fn(), onComplete: vi.fn() });

describe('ApiClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    getRecaptchaToken.mockReset();
    getRecaptchaToken.mockResolvedValue('recaptcha-token');
    respondWith(200, BALANCE);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('getCardBalance for a shop with no reCAPTCHA site key', () => {
    const api = new ApiClient({ subdomain: 'your-store', endpoint: V1, endpoint_v2: V2, recaptcha_site_key: null }, CONTEXT);

    it('calls version 1 with no reCAPTCHA token', async () => {
      await api.getCardBalance({ ...CARD });

      expect(request()).toMatchObject({
        url: `${V1}/your-store/cards/balance.json?currency=CAD&locale=en`,
        method: 'post',
        body: { number: CARD.number, pin: CARD.pin }
      });
      expect(request().headers).not.toHaveProperty('X-Verification-Token');
      expect(getRecaptchaToken).not.toHaveBeenCalled();
    });

    it('passes the balance to onSuccess', async () => {
      const { onSuccess, onError, onComplete } = callbacks();

      await api.getCardBalance({ ...CARD, onSuccess, onError, onComplete });

      expect(onSuccess).toHaveBeenCalledWith(BALANCE);
      expect(onError).not.toHaveBeenCalled();
      expect(onComplete).toHaveBeenCalledTimes(1);
    });

    it('passes a version 1 failure to onError as it came', async () => {
      const failure = { errors: [{ code: 'card_not_found', description: 'Could not find a card with the provided details.' }] };
      const { onSuccess, onError, onComplete } = callbacks();

      respondWith(404, failure);

      await api.getCardBalance({ ...CARD, onSuccess, onError, onComplete });

      expect(onError).toHaveBeenCalledWith(failure);
      expect(onSuccess).not.toHaveBeenCalled();
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
  });

  describe('getCardBalance for a shop with a reCAPTCHA site key', () => {
    const api = new ApiClient({ subdomain: 'your-store', endpoint: V1, endpoint_v2: V2, recaptcha_site_key: 'site-key' }, CONTEXT);

    it('calls version 2 with a token minted for a balance check', async () => {
      await api.getCardBalance({ ...CARD });

      expect(getRecaptchaToken).toHaveBeenCalledWith('site-key', 'balance_check');
      expect(request()).toMatchObject({
        url: `${V2}/your-store/cards/balance.json?currency=CAD&locale=en`,
        method: 'post',
        headers: { 'X-Verification-Token': 'recaptcha-token' },
        body: { number: CARD.number, pin: CARD.pin }
      });
    });

    it('mints a token for each call', async () => {
      await api.getCardBalance({ ...CARD });
      await api.getCardBalance({ ...CARD });

      expect(getRecaptchaToken).toHaveBeenCalledTimes(2);
    });

    it('passes a version 2 failure to onError as a list of errors', async () => {
      const { onSuccess, onError, onComplete } = callbacks();

      respondWith(401, {
        error: {
          type: 'authentication_error',
          code: 'recaptcha_failed',
          message: 'Could not verify the request with reCAPTCHA.',
          detail: 'your-store.myshopify.com'
        }
      });

      await api.getCardBalance({ ...CARD, onSuccess, onError, onComplete });

      expect(onError).toHaveBeenCalledWith({
        errors: [
          {
            code: 'recaptcha_failed',
            description: 'Could not verify the request with reCAPTCHA.',
            message: 'your-store.myshopify.com'
          }
        ]
      });
      expect(onSuccess).not.toHaveBeenCalled();
      expect(onComplete).toHaveBeenCalledTimes(1);
    });

    it('makes no request when no token can be had from Google', async () => {
      const { onSuccess, onError, onComplete } = callbacks();

      getRecaptchaToken.mockRejectedValue(new Error('The reCAPTCHA script could not be loaded.'));

      await api.getCardBalance({ ...CARD, onSuccess, onError, onComplete });

      expect(fetch).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledWith({
        errors: [
          {
            code: 'recaptcha_unavailable',
            description: 'Could not reach reCAPTCHA to verify the request.',
            message: 'The reCAPTCHA script could not be loaded.'
          }
        ]
      });
      expect(onSuccess).not.toHaveBeenCalled();
      expect(onComplete).toHaveBeenCalledTimes(1);
    });

    it('sends a token the caller minted, in place of its own', async () => {
      await api.getCardBalance({ ...CARD, options: { headers: { 'x-verification-token': 'callers-token' } } });

      expect(getRecaptchaToken).not.toHaveBeenCalled();
      expect(request().url).toContain(V2);
      expect(request().headers).toMatchObject({ 'x-verification-token': 'callers-token' });
      expect(request().headers).not.toHaveProperty('X-Verification-Token');
    });

    it('calls version 1 with the caller\'s token when one is passed', async () => {
      await api.getCardBalance({ ...CARD, options: { token: 'api-token' } });

      expect(getRecaptchaToken).not.toHaveBeenCalled();
      expect(request().url).toContain(V1);
      expect(request().headers).toMatchObject({ Authorization: 'Bearer api-token' });
      expect(request().headers).not.toHaveProperty('X-Verification-Token');
    });

    it('leaves every other call on version 1 with no reCAPTCHA token', async () => {
      await api.applyCard({ ...CARD });

      expect(getRecaptchaToken).not.toHaveBeenCalled();
      expect(request().url).toEqual(`${V1}/your-store/cards/apply.json?currency=CAD&locale=en`);
      expect(request().headers).not.toHaveProperty('X-Verification-Token');
    });
  });

  describe('getCardBalance with a reCAPTCHA site key and no version 2 endpoint', () => {
    const api = new ApiClient({ subdomain: 'your-store', endpoint: V1, recaptcha_site_key: 'site-key' }, CONTEXT);

    it('sends the token to version 1', async () => {
      await api.getCardBalance({ ...CARD });

      expect(request().url).toContain(V1);
      expect(request().headers).toMatchObject({ 'X-Verification-Token': 'recaptcha-token' });
    });
  });
});
