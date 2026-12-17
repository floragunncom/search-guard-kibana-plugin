/*
 *    Copyright 2021 floragunn GmbH
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import React, { useContext, useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { connect as connectFormik } from 'formik';
import { get } from 'lodash';
import { FormikComboBox } from '../../../../components';
import { AccountsService } from '../../../../services';
import { accountText } from '../../../../utils/i18n/account';
import { optionalText } from '../../../../utils/i18n/watch';
import buildActionAccounts from '../Actions/ActionAccount/utils/buildActionAccounts';
import { ACCOUNT_TYPE } from '../../../Accounts/utils/constants';

import { Context } from '../../../../Context';

// The Formik value is the plain "account" string of the request, so JSON watches round-trip unchanged.
const WebhookAccountField = ({ path, formik: { values } }) => {
  const context = useContext(Context);
  const [accounts, setAccounts] = useState([]);
  const account = get(values, path);

  useEffect(() => {
    const tenantScoped = context.isMultitenancyEnabled && context.tenantAccountPermissions.read;
    new AccountsService(context.httpClient, ACCOUNT_TYPE.WEBHOOK, tenantScoped)
      .search()
      .then(({ resp }) => setAccounts(resp))
      .catch((error) => {
        console.error('WebhookAccountField -- getAccounts', error);
        context.addErrorToast(error);
      });
  }, []);

  return (
    <FormikComboBox
      name={path}
      formRow
      rowProps={{
        label: accountText,
        helpText: optionalText,
        style: { paddingLeft: '0px' },
      }}
      elementProps={{
        isClearable: true,
        singleSelection: { asPlainText: true },
        placeholder: 'Select webhook account',
        options: buildActionAccounts(accounts, ACCOUNT_TYPE.WEBHOOK),
        selectedOptions: account ? [{ label: account }] : [],
        onBlur: (e, field, form) => {
          form.setFieldTouched(field.name, true);
        },
        onChange: ([option] = [], field, form) => {
          form.setFieldValue(field.name, option ? option.label : '');
        },
        'data-test-subj': 'sgWebhookAccountComboBox',
      }}
    />
  );
};

WebhookAccountField.propTypes = {
  path: PropTypes.string.isRequired,
  formik: PropTypes.object.isRequired,
};

export default connectFormik(WebhookAccountField);
