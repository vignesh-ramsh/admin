import { test } from "node:test";
import assert from "node:assert/strict";
import { emailProblem, usernameProblem } from "../src/lib/userNames.ts";

// The same names as authn's tests/test_usernames.py: the form and the server must agree.
test("usernames: plain letters, numbers and - . _ only", () => {
  for (const name of ["ravi", "Ravi.Kumar", "ravi_2", "r-k", "7", "a..b"]) assert.equal(usernameProblem(name), null, name);
  for (const name of ["josé", "jose\u0301", "r\u0430vi", "ravi\u200b", "கவிதா", "ravi😀", "\u0665", "\u212aim", "a b", "a@b", "a:b", "a+b", "a/b", ".ravi", "ravi.", "_ravi", "ravi-", "-", "a".repeat(33)])
    assert.ok(usernameProblem(name), name);
});

test("emails: the same, with + before the @", () => {
  for (const email of ["ravi@example.com", "Ravi.K-1_x+work@mail.example.co.in", "_r@example.com", "r@xn--bcher-kva.de"]) assert.equal(emailProblem(email), null, email);
  for (const email of ["josé@example.com", "r\u0430vi@example.com", "ravi@b\u00fccher.de", "ravi@ex\u0430mple.com", "o'neil@example.com", "a b@example.com", "a@b@example.com", "a@b+c.com", "a@example.com\u200b", "ravi", "ravi@example"])
    assert.ok(emailProblem(email), email);
});
