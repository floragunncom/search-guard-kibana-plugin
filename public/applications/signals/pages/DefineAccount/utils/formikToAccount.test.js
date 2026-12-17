import {
  buildEmailAccount,
  buildWebhookAccount,
  formikToAccount,
} from './formikToAccount';
import { ACCOUNT_TYPE } from '../../Accounts/utils/constants';

describe('formikToAccount', () => {
  test('can build email destiantion', () => {
    expect(formikToAccount({
      type: ACCOUNT_TYPE.EMAIL
    })).toEqual({
      type: ACCOUNT_TYPE.EMAIL
    });
  });

  test('can build slack destiantion', () => {
    expect(formikToAccount({
      type: ACCOUNT_TYPE.SLACK
    })).toEqual({
      type: ACCOUNT_TYPE.SLACK
    });
  });
});

describe('buildEmailAccount', () => {
  test('can build account', () => {
    expect(buildEmailAccount({
      type: ACCOUNT_TYPE.EMAIL,
      default_to: [{ label: 'b@mail.com' }, { label: 'c@mail.com' }],
      default_cc: [{ label: 'b@mail.com' }, { label: 'c@mail.com' }],
      default_bcc: [{ label: 'b@mail.com' }, { label: 'c@mail.com' }],
      trusted_hosts: [{ label: 'b@mail.com' }, { label: 'c@mail.com' }],
    })).toEqual({
      type: ACCOUNT_TYPE.EMAIL,
      default_to: ['b@mail.com', 'c@mail.com'],
      default_cc: ['b@mail.com', 'c@mail.com'],
      default_bcc: ['b@mail.com', 'c@mail.com'],
      trusted_hosts: ['b@mail.com', 'c@mail.com'],
    });
  });
});

describe('buildWebhookAccount', () => {
  test('can build account with auth and headers', () => {
    expect(
      formikToAccount({
        type: ACCOUNT_TYPE.WEBHOOK,
        method: 'PUT',
        url: 'https://example.com',
        path: '',
        query_params: '',
        headers: '{ "X-Token": "abc" }',
        auth: { username: 'user', password: 'pw' },
      })
    ).toEqual({
      type: ACCOUNT_TYPE.WEBHOOK,
      method: 'PUT',
      url: 'https://example.com',
      headers: { 'X-Token': 'abc' },
      auth: { type: 'basic', username: 'user', password: 'pw' },
    });
  });

  test('omits empty method, headers and auth', () => {
    expect(
      formikToAccount(
        buildWebhookAccount({
          type: ACCOUNT_TYPE.WEBHOOK,
          method: '',
          url: 'https://example.com',
          headers: '{}',
          auth: { username: '', password: '' },
        })
      )
    ).toEqual({
      type: ACCOUNT_TYPE.WEBHOOK,
      url: 'https://example.com',
    });
  });
});
