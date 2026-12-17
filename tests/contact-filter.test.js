import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  filterSpamContact,
  matchKnownCampaign,
  normalizeMessageForQuery,
  normalizeText,
} from "../workers/app/contact-filter.js";

function fakeDb(result = null) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...args) {
          calls.push({ sql, args });
          return { first: async () => result };
        },
      };
    },
  };
}

const baseContact = {
  id: 42,
  email: "someone@example.com",
  name: "Maria",
  company: "Loja Vista",
  message: "Preciso de um sistema para controlar estoque e vendas.",
};

describe("contact prefilter (spam campaigns)", () => {
  it("normalizes text and messages", () => {
    assert.equal(normalizeText("  Próximo   DESAFIO  "), "proximo desafio");
    assert.equal(normalizeMessageForQuery("  Hola,\n  quería   saber  "), "hola, quería saber");
  });

  it("matches known generic-information campaign", () => {
    const contact = {
      ...baseContact,
      name: "Kevin",
      message:
        "Gostaria de mais informações. Por favor, contacte-me por e-mail — vamos conversar sobre o seu próximo desafio.",
    };
    assert.ok(matchKnownCampaign(contact));
    assert.match(matchKnownCampaign(contact), /pedido genérico/);
  });

  it("matches known sender campaign regardless of translated message", () => {
    const contact = {
      ...baseContact,
      name: "Robertfelia",
      company: "google",
      message: "Ciao, volevo sapere il tuo prezzo.",
    };
    assert.ok(matchKnownCampaign(contact));
    assert.match(matchKnownCampaign(contact), /remetente de campanha/);
  });

  it("known campaign -> spam without querying DB", async () => {
    const db = fakeDb();
    const res = await filterSpamContact(db, {
      ...baseContact,
      name: "Robertfelia",
      company: "google",
      message: "Hi, I wanted to know your price.",
    });
    assert.equal(res.type, "spam");
    assert.equal(res.confidence, 1);
    assert.match(res.reason, /campanha conhecida/);
    assert.equal(db.calls.length, 0);
  });

  it("repeated message across 2+ other emails -> spam", async () => {
    const db = fakeDb({ n: 20, emails: 15 });
    const res = await filterSpamContact(db, baseContact);
    assert.equal(res.type, "spam");
    assert.match(res.reason, /mensagem repetida/);

    assert.equal(db.calls.length, 1);
    assert.match(db.calls[0].sql, /LOWER\(TRIM\(message\)\) = \?/);
    assert.match(db.calls[0].sql, /id != \?/);
    assert.deepEqual(db.calls[0].args, [
      42,
      "preciso de um sistema para controlar estoque e vendas.",
    ]);
  });

  it("same email repeating 3+ times -> spam", async () => {
    const db = fakeDb({ n: 3, emails: 1 });
    const res = await filterSpamContact(db, baseContact);
    assert.equal(res.type, "spam");
  });

  it("genuine first contact with no duplicates -> null (falls through to AI)", async () => {
    const db = fakeDb({ n: 0, emails: 0 });
    const res = await filterSpamContact(db, baseContact);
    assert.equal(res, null);
  });

  it("one previous email only is not enough by repetition alone", async () => {
    const db = fakeDb({ n: 1, emails: 1 });
    const res = await filterSpamContact(db, baseContact);
    assert.equal(res, null);
  });

  it("empty message or missing id -> null without querying", async () => {
    const db = fakeDb();
    assert.equal(await filterSpamContact(db, { id: 1, message: "   " }), null);
    assert.equal(await filterSpamContact(db, { id: null, message: "oi" }), null);
    assert.equal(db.calls.length, 0);
  });

  it("normalizes null-ish DB aggregates to zero", async () => {
    const db = fakeDb({ n: null, emails: null });
    assert.equal(await filterSpamContact(db, baseContact), null);
  });
});
