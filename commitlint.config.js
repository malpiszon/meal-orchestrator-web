// Conventional Commits (`type(scope): summary`); the subject's case is not checked.
export default {
  extends: ["@commitlint/config-conventional"],
  rules: { "subject-case": [0] },
};
