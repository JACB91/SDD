/** @type {import('stylelint').Config} */
module.exports = {
  extends: [
    'stylelint-config-standard-scss',
    'stylelint-config-prettier-scss',
  ],
  rules: {
    'selector-max-id': 0,
    'selector-class-pattern': '^[a-z][a-zA-Z0-9-]*$',
    'no-descending-specificity': null,
    'declaration-no-important': true,
    'max-nesting-depth': 3,
    'color-no-hex': [true, { severity: 'warning' }],
    'length-zero-no-unit': true,
    'shorthand-property-no-redundant-values': true,
    'declaration-block-no-redundant-longhand-properties': true,
    'order/properties-alphabetical-order': true,
  },
  plugins: ['stylelint-order'],
};
