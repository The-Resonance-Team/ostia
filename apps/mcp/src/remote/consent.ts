import type { McpServiceDirectory, McpServiceScope } from '@ostia/contracts';

export function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/gu,
    (char) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char]!,
  );
}

export function html(content: string, nonce: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Control MCP access</title>
<style nonce="${nonce}">
  body{background:#f4f6f8;color:#17212b;font:16px system-ui,sans-serif;margin:0}
  main{background:white;max-width:42rem;margin:4vh auto;padding:clamp(1rem,4vw,2rem);border:1px solid #dfe4e8;border-radius:14px}
  h1{font-size:1.65rem;margin-top:0} p{line-height:1.5;overflow-wrap:anywhere}
  fieldset{margin:1rem 0;border:1px solid #c6cfd8;border-radius:8px;padding:1rem}
  label{display:block;margin:.5rem 0} button{padding:.55rem .85rem;border-radius:6px;border:1px solid #146658;background:white;color:#17463f;font:inherit;margin-right:.5rem}
  button[value=approve],button[value=login]{background:#146658;color:white}
  :focus-visible{outline:3px solid #318e80;outline-offset:3px}
</style><main>${content}</main></html>`;
}

export function serviceGrants(
  form: { getAll(name: string): unknown[] },
  directory: McpServiceDirectory[],
): McpServiceScope[] {
  return directory.flatMap(({ provider, capability, accounts }) => {
    const field = `${provider}:${capability}`;
    const checked = form.getAll(field);
    const fullAccounts = checked.includes('*');
    const accountIds = fullAccounts
      ? []
      : accounts.filter(({ id }) => checked.includes(id)).map(({ id }) => id);
    return fullAccounts || accountIds.length
      ? [{ provider, capability, fullAccounts, accountIds }]
      : [];
  });
}

export function consentPage(
  nonce: string,
  handle: string,
  client: { clientName: string; redirectHost: string; clientDomain?: string | null },
  directory: McpServiceDirectory[],
) {
  const safe = escapeHtml;
  const services = directory
    .map(({ provider, capability, accounts }) => {
      const name = `${provider}:${capability}`;
      const serviceLabel =
        provider === 'context7' && capability === 'ai' ? 'Documentation search' : capability;
      return `<fieldset data-service><legend>${safe(serviceLabel)} · ${safe(provider)}</legend>
    <label><input type="checkbox" name="${safe(name)}" value="*" data-full> Full accounts, including future accounts</label>
    ${accounts.map(({ label, id }) => `<label><input type="checkbox" name="${safe(name)}" value="${safe(id)}"> ${safe(label)}</label>`).join('')}
    </fieldset>`;
    })
    .join('');
  return html(
    `<h1>Authorize Control MCP</h1>
<p><strong>${safe(client.clientName)}</strong> wants access to Control. After you approve, the browser returns to <strong>${safe(client.redirectHost)}</strong>.</p>
${client.clientDomain ? `<p>Publisher: ${safe(client.clientDomain)}</p>` : ''}
<form method="post" action="/authorize">
  <input type="hidden" name="handle" value="${safe(handle)}">
  <fieldset><legend>1. Access level</legend>
    <label><input type="radio" name="level" value="read" required> Read · inspect and search</label>
    <label><input type="radio" name="level" value="write"> Write · send, create and update</label>
    <label><input type="radio" name="level" value="full"> Full access · read, write and delete</label>
  </fieldset>
  <section id="services" hidden><h2>2. Services and providers</h2>${services || '<p>No account is configured in Control.</p>'}</section>
  <section id="review" hidden aria-live="polite"><h2>3. Review access</h2><p id="summary"></p></section>
  <button type="button" id="review-button" hidden>Review access</button>
  <button name="decision" value="approve" id="approve" hidden>Authorize</button>
  <button name="decision" value="deny" formnovalidate>Cancel</button>
</form>
<script nonce="${nonce}">
const form = document.querySelector('form');
const services = document.querySelector('#services');
const review = document.querySelector('#review');
const reviewButton = document.querySelector('#review-button');
const approval = document.querySelector('#approve');
form.addEventListener('change', ({target}) => {
  services.hidden = !form.querySelector('[name=level]:checked');
  reviewButton.hidden = services.hidden;
  review.hidden = approval.hidden = true;
  const group = target.closest('[data-service]');
  if (!group) return;
  const full = group.querySelector('[data-full]');
  if (target === full) {
    for (const account of group.querySelectorAll('input:not([data-full])')) account.checked = full.checked;
  } else if (!target.checked) {
    full.checked = false;
  }
});
reviewButton.addEventListener('click', () => {
  const selected = [...form.querySelectorAll('[data-service] input:checked')].filter((entry) =>
    entry.hasAttribute('data-full') || !entry.closest('fieldset').querySelector('[data-full]').checked
  );
  const details = selected.map((entry) => entry.closest('fieldset').querySelector('legend').textContent + ' / ' + entry.closest('label').textContent.trim());
  document.querySelector('#summary').textContent = selected.length
    ? form.querySelector('[name=level]:checked').closest('label').textContent.trim() + '. ' + details.join('; ')
    : 'Select at least one account or Full accounts.';
  review.hidden = false;
  approval.hidden = selected.length === 0;
});
</script>`,
    nonce,
  );
}
