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

import React, { useContext } from 'react';
import { connect as connectFormik } from 'formik';
import PropTypes from 'prop-types';
import { EuiSpacer } from '@elastic/eui';
import {
  ContentPanel,
  FormikFieldText,
  FormikFieldPassword,
  FormikSelect,
  FormikCodeEditorSG,
  FormikErrorsCallOut,
} from '../../../../components';
import {
  isInvalid,
  hasError,
  validateName,
  validateEmptyField,
  validateJsonString,
} from '../../../../utils/validate';
import { AccountsService } from '../../../../services';
import { accountText } from '../../../../utils/i18n/account';
import {
  nameText,
  urlText,
  methodText,
  headersText,
  usernameText,
  passwordText,
} from '../../../../utils/i18n/common';
import { pathText, queryParamsText, optionalText } from '../../../../utils/i18n/watch';
import { ACCOUNT_TYPE } from '../../../Accounts/utils/constants';

import { Context } from '../../../../Context';

// An empty method lets the backend fall back to the action's method or POST
const METHOD_OPTIONS = [
  { value: '', text: '' },
  { value: 'GET', text: 'GET' },
  { value: 'POST', text: 'POST' },
  { value: 'PUT', text: 'PUT' },
  { value: 'DELETE', text: 'DELETE' },
];

const renderTextField = (path, label, validate) => {
  const formikProps = {};
  const rowProps = { label, isInvalid, error: hasError };

  if (typeof validate === 'function') {
    formikProps.validate = validate;
  } else {
    rowProps.helpText = optionalText;
  }

  return (
    <FormikFieldText
      name={path}
      formRow
      rowProps={rowProps}
      elementProps={{
        isInvalid,
        onFocus: (e, field, form) => {
          form.setFieldError(field.name, undefined);
        },
      }}
      formikFieldProps={{ ...formikProps }}
    />
  );
};

const WebhookAccount = ({ formik: { values, errors }, id, tenantScoped }) => {
  const { httpClient, editorTheme, editorOptions } = useContext(Context);
  const isUpdatingName = id !== values._id;

  return (
    <ContentPanel
      titleSize="s"
      title={
        <p>
          {accountText} {values.type}
        </p>
      }
    >
      <FormikErrorsCallOut errors={errors} />
      <EuiSpacer />

      {renderTextField(
        '_id',
        nameText,
        validateName(
          new AccountsService(httpClient, ACCOUNT_TYPE.WEBHOOK, tenantScoped),
          isUpdatingName
        )
      )}
      <FormikSelect
        name="method"
        formRow
        rowProps={{ label: methodText, helpText: optionalText }}
        elementProps={{ options: METHOD_OPTIONS }}
      />
      {renderTextField('url', urlText, validateEmptyField)}
      {renderTextField('path', pathText)}
      {renderTextField('query_params', queryParamsText)}
      <FormikCodeEditorSG
        name="headers"
        formRow
        rowProps={{
          label: headersText,
          helpText: optionalText,
          isInvalid,
          error: hasError,
        }}
        elementProps={{
          isInvalid,
          setOptions: {
            ...editorOptions,
            maxLines: 10,
            minLines: 10,
          },
          mode: 'json',
          theme: editorTheme,
          onChange: (e, text, field, form) => {
            form.setFieldValue(field.name, text);
          },
          onBlur: (e, field, form) => {
            form.setFieldTouched(field.name, true);
          },
        }}
        formikFieldProps={{
          validate: validateJsonString,
        }}
      />
      {renderTextField('auth.username', usernameText)}
      <FormikFieldPassword
        name="auth.password"
        formRow
        rowProps={{
          label: passwordText,
          helpText: optionalText,
        }}
      />
    </ContentPanel>
  );
};

WebhookAccount.propTypes = {
  formik: PropTypes.object.isRequired,
  id: PropTypes.string,
  tenantScoped: PropTypes.bool,
};

export default connectFormik(WebhookAccount);
