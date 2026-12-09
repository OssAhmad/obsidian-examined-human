export const SCORECARD_TYPE_RULES = Object.freeze(Object.fromEntries(
  ['member-access', 'call', 'assignment', 'argument', 'return']
    .map(family => [`@typescript-eslint/no-unsafe-${family}`, 'error']),
));
