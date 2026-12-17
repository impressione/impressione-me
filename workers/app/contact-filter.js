// Filtro determinístico anti-spam executado antes do classificador de IA.
//
// Os golpes mais frequentes no formulário são campanhas que repetem a mesma
// mensagem (inclusive traduzida para dezenas de idiomas) com vários e-mails
// diferentes. O clef-flash às vezes lê esses pedidos genéricos de preço como
// `real_contact`; repetição + assinaturas conhecidas resolvem sem gastar IA.

export function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeMessageForQuery(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

const KNOWN_MESSAGE_MARKERS = [
  "vamos conversar sobre o seu proximo desafio",
];

const KNOWN_SENDERS = [
  { name: "robertfelia", company: "google" },
];

export function matchKnownCampaign(contact) {
  const message = normalizeText(contact?.message);
  if (KNOWN_MESSAGE_MARKERS.some((marker) => message.includes(marker))) {
    return "pedido genérico de informações";
  }

  const name = normalizeText(contact?.name);
  const company = normalizeText(contact?.company);
  for (const sender of KNOWN_SENDERS) {
    if (name === sender.name && company === sender.company) {
      return "remetente de campanha";
    }
  }

  return null;
}

// Regras de repetição:
// - mesma mensagem já vista em pelo menos 2 outros e-mails (3 no total), ou
// - mesma mensagem repetida 3+ vezes por qualquer e-mail anterior.
export const REPEATED_MIN_OTHER_EMAILS = 2;
export const REPEATED_MIN_PRIOR_ROWS = 3;

export async function filterSpamContact(db, contact) {
  const known = matchKnownCampaign(contact);
  if (known) {
    return { type: "spam", confidence: 1, reason: `filtro: campanha conhecida (${known})` };
  }

  const message = normalizeMessageForQuery(contact?.message);
  const contactId = Number(contact?.id);
  if (
    !message ||
    contact?.id == null ||
    !Number.isInteger(contactId) ||
    contactId <= 0
  ) {
    return null;
  }

  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n, COUNT(DISTINCT LOWER(email)) AS emails
       FROM contacts
       WHERE id != ? AND LOWER(TRIM(message)) = ?`,
    )
    .bind(contactId, message)
    .first();

  const previous = Number(row?.n ?? 0);
  const otherEmails = Number(row?.emails ?? 0);

  if (
    otherEmails >= REPEATED_MIN_OTHER_EMAILS ||
    previous >= REPEATED_MIN_PRIOR_ROWS
  ) {
    return {
      type: "spam",
      confidence: 1,
      reason: `filtro: mensagem repetida (${previous} contatos anteriores, ${otherEmails} e-mails)`,
    };
  }

  return null;
}
