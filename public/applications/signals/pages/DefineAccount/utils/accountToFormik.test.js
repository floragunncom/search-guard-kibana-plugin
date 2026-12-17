import {
  buildFormikEmailAccount,
  accountToFormik
} from './accountToFormik';
import { formikToAccount } from './formikToAccount';
import { ACCOUNT_TYPE } from '../../Accounts/utils/constants';
import * as DEFAULTS from './defaults';

describe('accountToFormik', () => {
  test('can switch to email formik', () => {
    const formik = accountToFormik({
      type: ACCOUNT_TYPE.EMAIL
    });

    expect(formik.type).toBe(ACCOUNT_TYPE.EMAIL);
  });

  test('can switch to slack formik', () => {
    const formik = accountToFormik({
      type: ACCOUNT_TYPE.SLACK
    });

    expect(formik.type).toBe(ACCOUNT_TYPE.SLACK);
  });
});

describe('buildFormikEmailAccount', () => {
  test('can build formik', () => {
    expect(buildFormikEmailAccount({
      type: ACCOUNT_TYPE.EMAIL,
      default_to: ['b@mail.com', 'c@mail.com'],
      default_cc: ['b@mail.com', 'c@mail.com'],
      default_bcc: ['b@mail.com', 'c@mail.com'],
      trusted_hosts: ['b@mail.com', 'c@mail.com']
    })).toEqual({
      ...DEFAULTS[ACCOUNT_TYPE.EMAIL],
      default_to: [{ label: 'b@mail.com' }, { label: 'c@mail.com' }],
      default_cc: [{ label: 'b@mail.com' }, { label: 'c@mail.com' }],
      default_bcc: [{ label: 'b@mail.com' }, { label: 'c@mail.com' }],
      trusted_hosts: [{ label: 'b@mail.com' }, { label: 'c@mail.com' }]
    });
  });
});

describe('buildFormikWebhookAccount', () => {
  test('can build formik', () => {
    expect(
      accountToFormik({
        type: ACCOUNT_TYPE.WEBHOOK,
        _id: 'hook',
        url: 'https://example.com',
        headers: { 'X-Token': 'abc' },
        auth: { type: 'basic', username: 'user', password: 'pw' },
      })
    ).toEqual({
      ...DEFAULTS[ACCOUNT_TYPE.WEBHOOK],
      _id: 'hook',
      url: 'https://example.com',
      headers: JSON.stringify({ 'X-Token': 'abc' }, null, 2),
      auth: { username: 'user', password: 'pw' },
    });
  });

  test('round-trips an account', () => {
    const account = {
      type: ACCOUNT_TYPE.WEBHOOK,
      _id: 'hook',
      method: 'GET',
      url: 'https://example.com',
      path: '/p',
      query_params: 'a=b',
      headers: { 'X-Token': 'abc' },
      auth: { type: 'basic', username: 'user', password: 'pw' },
    };

    expect(formikToAccount(accountToFormik(account))).toEqual(account);
  });
});
