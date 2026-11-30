import { activityKinds } from './customer-activity.js';
import { searchKinds } from './record-search.js';
import { readinessChecks } from './readiness.js';
import { handoffKinds } from './handoffs.js';
import { areaKinds } from './site-areas.js';
import { requestLabels, requestSources, requestStatuses } from './intake.js';
import { serviceDurations } from './catalog.js';
import { gridSize } from './territory.js';
import { clockField } from './properties.js';
import { forecastLengths, planningGroups } from './planning.js';
import { CLOSEOUT_CHECKS } from './closeouts.js';
import { formatEastern, isExpired } from './expiration.js';
import { PAYMENT_METHODS } from './invoices.js';

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

const money = cents => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD',
}).format(cents / 100);

export function layout(title, content, { restricted = false } = {}) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} · AYC Operations</title>
  <link rel="stylesheet" href="/assets/app.css">
  ${restricted ? '<header><strong>AYC Operations</strong></header>' : `<header><a class="brand" href="/today">AYC Operations</a><nav aria-label="Main navigation">
    <a href="/find">Find</a>
    <a href="/today">Today</a><a href="/customers">Customers</a><a href="/quotes">Quotes</a><a href="/requests">Intake</a><a href="/invoices">Invoices</a>
    <a href="/schedule">Schedule</a><a href="/dispatch">Dispatch</a><a href="/crews">Crews</a><a href="/cleaner">Cleaner</a><a href="/zones">Zones</a><a href="/planning">Planning</a><a href="/settings">Settings</a>
  </nav><form method="post" action="/logout"><button>Sign out</button></form></header>`}
  <main><h1>${escape(title)}</h1>${content}</main></html>`;
}

export function directory(customers, query) {
  const rows = customers.map(customer => `<li><a href="/customers/${customer.id}">
    ${escape(customer.name)}</a> · ${escape(customer.reference)} · ${customer.quote_count} quotes</li>`).join('');
  return layout('Customers', `
    <form method="get" action="/customers"><label>Search <input name="q" value="${escape(query)}"></label><button>Search</button></form>
    ${rows ? `<ul>${rows}</ul>` : '<p>No matching customers.</p>'}
    <h2>Add customer</h2>
    <form method="post" action="/customers">
      <label>Name <input name="name" required maxlength="80"></label>
      <label>Site reference <input name="reference" required maxlength="80" placeholder="Sample property"></label>
      <button>Add customer</button>
    </form>`);
}

export const SERVICE_LABELS = { standard: 'Standard', deep: 'Deep clean', moveout: 'Move-out' };

function scopeFields(scope = {}) {
  const options = Object.entries(SERVICE_LABELS).map(([key, label]) =>
    `<option value="${key}"${scope.service === key ? ' selected' : ''}>${label}</option>`).join('');
  return `<label>Service <select name="service">${options}</select></label>
  <label>Square feet <input type="number" name="squareFeet" required min="100" max="20000"
    value="${escape(scope.squareFeet ?? 1000)}"></label>
  <label>Bathrooms <input type="number" name="bathrooms" required min="0" max="20"
    value="${escape(scope.bathrooms ?? 1)}"></label>`;
}

function locationForm(customerId, location, zones) {
  const suffix = location ? '/' + location.id : '';
  return `<form method="post" action="/customers/${customerId}/locations${suffix}">
    <label>Site reference <input name="reference" required maxlength="80" value="${escape(location?.reference ?? '')}"></label>
    <label>Access instructions <textarea name="access" maxlength="500">${escape(location?.access_notes ?? '')}</textarea></label>
    <label>Service notes <textarea name="notes" maxlength="500">${escape(location?.service_notes ?? '')}</textarea></label>
    <label>Service zone <select name="zoneId"><option value="">Unassigned</option>
    ${zones.map(zone => `<option value="${zone.id}"${zone.id === location?.zone_id ? ' selected' : ''}>
      ${escape(zone.name)}</option>`).join('')}</select></label>
    <label>Preferred earliest arrival <input type="time" name="arrivalFrom" value="${clockField(location?.arrival_from)}"></label>
    <label>Preferred latest arrival <input type="time" name="arrivalUntil" value="${clockField(location?.arrival_until)}"></label>
    <button>${location ? 'Save location' : 'Add location'}</button></form>`;
}

export function customerPage(customer, quotes, bookings = [], locations = [], invoices = [], { zones = [], contact = {}, changes = {}, requests = [] } = {}) {
  const rows = quotes.map(quote => `<li><a href="/quotes/${quote.id}">${escape(quote.title)}</a>
    · ${escape(quote.status)} · Revision ${quote.current_revision}</li>`).join('');
  return layout(customer.name, `<p>Site reference: ${escape(customer.reference)} · <a href="/customers/${customer.id}/activity">Customer activity</a></p>
    <div class="grid"><section class="panel"><h2>Service details</h2>
    <p><strong>Access instructions</strong></p><p class="notes">${escape(customer.access_notes || 'None recorded.')}</p>
    <p><strong>Service notes</strong></p><p class="notes">${escape(customer.service_notes || 'None recorded.')}</p>
    <details><summary>Contact details${contact.preference && contact.preference !== 'none' ? ' · ' + escape(contact.preference) : ''}</summary>
      <form method="post" action="/customers/${customer.id}/contact">
        <label>Email <input name="email" type="email" maxlength="160" value="${escape(contact.email ?? '')}"></label>
        <label>Phone <input name="phone" type="tel" maxlength="32" value="${escape(contact.phone ?? '')}"></label>
        <label>Preferred contact <select name="preference">
          ${[['none', 'No preference'], ['email', 'Email'], ['phone', 'Phone']].map(([value, label]) =>
            `<option value="${value}"${contact.preference === value ? ' selected' : ''}>${label}</option>`).join('')}
        </select></label>
        <button>Save contact details</button>
      </form></details>
    <details><summary>Edit customer and service details</summary>
    <form method="post" action="/customers/${customer.id}/edit">
    <label>Name <input name="name" required maxlength="80" value="${escape(customer.name)}"></label>
    <label>Site reference <input name="reference" required maxlength="80" value="${escape(customer.reference)}"></label>
    <label>Access instructions <textarea name="access" maxlength="500">${escape(customer.access_notes ?? '')}</textarea></label>
    <label>Service notes <textarea name="notes" maxlength="500">${escape(customer.service_notes ?? '')}</textarea></label>
    <button>Save customer details</button></form></details></section>
    <section class="panel"><h2>Booking history</h2>${jobList(bookings)}</section></div>
    <h2>Invoices</h2>${invoices.length ? invoiceTable(invoices, { showCustomer: false }) : '<p>No invoices yet.</p>'}
    <section class="panel"><h2>Service requests</h2>
      <p><a href="/customers/${customer.id}/requests/new">Record a request</a></p>
      ${requests.length ? requestRows(requests) : '<p>No service requests for this customer.</p>'}
    </section>
    <h2>Quote history</h2>${rows ? `<ul>${rows}</ul>` : '<p>No quotes yet.</p>'}
    <h2>Service locations</h2>
    ${locations.map(location => `<details id="property-${location.id}"><summary>${escape(location.reference)}${location.is_default ? ' · Default' : ''}</summary>
      <p><a href="/customers/${customer.id}/locations/${location.id}/areas">Manage property work areas</a></p>
      ${locationForm(customer.id, location, zones)}
      <form action="/customers/${customer.id}/locations/${location.id}/pin" method="post">
        <h3>Property map pin</h3><p>Use the fictional grid in <a href="/territory">Territory</a>.
        Clear both fields to remove the pin.</p>
        <label>Column <input type="number" min="1" max="${gridSize}" name="column" value="${location.column_number ?? ''}"></label>
        <label>Row <input type="number" min="1" max="${gridSize}" name="row" value="${location.row_number ?? ''}"></label>
        <button>Save map pin</button>
      </form>
      ${changes[location.id]?.length ? `<h3>Routing changes</h3><ul>${changes[location.id].map(change =>
        `<li>${escape(change.detail)} · ${escape(formatEastern(change.occurred_at))}
          ${change.actor ? ' · ' + escape(change.actor) : ''}</li>`).join('')}</ul>` : ''}
      </details>`).join('')}
    <details><summary>Add a service location</summary>${locationForm(customer.id, undefined, zones)}</details>
    <h2>New quote</h2><form method="post" action="/customers/${customer.id}/quotes">
    <label>Job title <input name="title" required maxlength="80"></label>
    ${locations.length ? `<label>Service location <select name="locationId">${locations.map(location =>
      `<option value="${location.id}">${escape(location.reference)}</option>`).join('')}</select></label>` : ''}
    ${scopeFields()}<button>Save draft quote</button></form>`);
}

// One line about a revision's validity. Revisions saved before expiration existed have none.
function validity({ expires_at: expiresAt, expired }) {
  if (!expiresAt) return 'No expiration date (issued before quotes expired).';
  return (expired ? 'Expired after ' : 'Valid until ') + formatEastern(expiresAt) + '.';
}

export function quotePage(quote, customer, recovery, crews = [], preparations = [], selection) {
  const hiddenRevision = `<input type="hidden" name="revision" value="${quote.current_revision}">`;
  const current = quote.revisions.find(revision => revision.number === quote.current_revision);
  const history = quote.revisions.map(({ number, estimate, created_at: date, ...revision }) => `
    <article><h3>Revision ${number} · ${money(estimate.totalCents)}</h3>
      <p>${escape(validity(revision))}</p>
      <p>${escape(estimate.scope.service)} · ${estimate.scope.squareFeet} sq ft ·
        ${estimate.scope.bathrooms} bathrooms · ${escape(estimate.rateVersion)}</p>
      ${estimate.rates ? `<p>Rates: ${escape(money(estimate.rates.squareFootCents))} per sq ft ·
        ${escape(money(estimate.rates.bathroomCents))} per bathroom ·
        ${escape(money(estimate.rates.minimumCents))} minimum</p>` : ''}
      <ul>${estimate.lines.map(line => `<li>${escape(line.label)} · ${money(line.cents)}</li>`).join('')}</ul>
      <small>${escape(date)}</small>
    </article>`).join('');
  const status = current.expired
    ? `Revision ${current.number} expired after ${escape(formatEastern(current.expires_at))}. It can no longer be
      accepted. Decline it, or save a revision to issue a fresh quote at the current rates.`
    : `Revision ${current.number}: ${escape(validity(current))}`;
  const actions = quote.status === 'draft' ? `
    <p><strong>${status}</strong></p>
    <h2>Revise quote</h2><form method="post" action="/quotes/${quote.id}/revise">
    ${hiddenRevision}${scopeFields(quote.revisions[0].estimate.scope)}<button>Save revision</button></form>
    <h2>Record customer decision</h2><form method="post" action="/quotes/${quote.id}/decision">
    ${hiddenRevision}${current.expired ? '' : '<button name="outcome" value="accepted">Accept quote</button>'}
    <button name="outcome" value="declined">Decline quote</button></form>` : `
    <p>Revision ${quote.decision.revision} ${escape(quote.decision.outcome)}
    on ${escape(quote.decision.created_at)}.</p>`;
  return layout(quote.title, `<p><a href="/customers/${customer.id}">${escape(customer.name)}</a>
    · ${escape(quote.status)}</p><p>Service location: ${escape(quote.site.reference)}</p><h2>Estimate history</h2>${history}${actions}${bookingSection(quote, recovery, crews, preparations.find(item => item.service === current.estimate.scope.service), selection)}`);
}

function time(minute) {
  return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
}

function slotFields(booking, values = {}, crews = []) {
  const duration = Number(values.duration ?? (booking ? booking.end_minute - booking.start_minute : 120));
  return `<label>Crew <select name="crewId">${crews.map(crew =>
    `<option value="${crew.id}"${crew.id === Number(values.crewId ?? booking?.crew_id ?? 1) ? ' selected' : ''}>${escape(crew.name)}</option>`).join('')}</select></label>
    <label>Date <input type="date" name="date" value="${escape(values.date ?? booking?.day ?? '')}" required></label>
    <label>Start (Eastern time) <input type="time" name="start" step="1800" min="08:00"
    value="${escape(values.start ?? time(booking?.start_minute ?? 540))}" required></label>
    <label>Duration <select name="duration">${serviceDurations.map(minutes =>
      `<option value="${minutes}"${duration === minutes ? ' selected' : ''}>${minutes} minutes</option>`).join('')}</select></label>`;
}

function bookingError(recovery) {
  return recovery ? `<p role="alert">${escape(recovery.message)}</p>` : '';
}

function bookingSection(quote, recovery, crews, preparation, selection) {
  if (quote.status !== 'accepted') return '';
  const rows = quote.bookings.map(booking => `<li><a href="/bookings/${booking.id}">
    ${escape(booking.day)} at ${time(booking.start_minute)}</a> · ${escape(booking.job_state ?? booking.status)}</li>`).join('');
  const active = quote.bookings.some(booking => booking.status === 'scheduled' && booking.recurring_visit_id == null);
  return `<h2>Bookings</h2><p><a href="/quotes/${quote.id}/recurring">Recurring service plan</a></p>${bookingError(recovery)}${rows ? `<ul>${rows}</ul>` : '<p>No bookings yet.</p>'}
    ${active ? '' : `<p><a href="/open-slots?quote=${quote.id}">Find an opening for this quote</a></p>
    ${selection ? '<p>Review the selected time and crew, then save the booking.</p>' : ''}
    <form method="post" action="/quotes/${quote.id}/book">
    ${slotFields(null, { duration: preparation?.duration, ...selection, ...recovery?.fields }, crews)}<button>Schedule cleaning</button></form>`}`;
}

export function schedulePage(day, bookings, week = [], crews = []) {
  const rows = bookings.map(booking => `<li>${time(booking.start_minute)}–${time(booking.end_minute)}
    · <a href="/bookings/${booking.id}">${escape(booking.title)}</a>
    · ${escape(booking.name)} · ${escape(booking.job_state ?? booking.status)} · ${escape(booking.crew_name)}</li>`).join('');
  return layout('Cleaning schedule', `<form method="get" action="/schedule">
    <label>Day <input type="date" name="day" value="${escape(day)}" required></label>
    <button>Show day</button></form><h2>${escape(day)} · Eastern time</h2>
    ${rows ? `<ul>${rows}</ul>` : '<p>No jobs on this day.</p>'}
    <h2>Week at a glance</h2>${crews.map(crew => `<section><h3>${escape(crew.name)}</h3>
    <div class="week">${week.map(({ date, jobs }) => `<article>
    <h3><a href="/schedule?day=${date}">${date}</a></h3>
    ${jobList(jobs.filter(job => job.crew_id === crew.id))}</article>`).join('')}</div></section>`).join('')}`);

}

// The booking's invoice panel. The server refuses to invoice a job that is not completed; hiding the
// button here only keeps the page tidy.
function invoiceSection(booking, invoice, estimate, revision) {
  if (invoice) {
    return `<section class="panel"><h2>Invoice</h2><p><a href="/invoices/${invoice.id}">${escape(invoice.number)}</a>
      · ${money(invoice.total_cents)} · ${invoiceStatus(invoice)}</p></section>`;
  }
  if (booking.job_state !== 'completed') return '';
  return `<section class="panel"><h2>Invoice</h2><p>Not invoiced yet. The invoice bills ${money(estimate.totalCents)}
    from accepted quote revision ${revision}.</p><form method="post" action="/bookings/${booking.id}/invoice">
    <button>Create invoice</button></form></section>`;
}

function closeoutReview(booking, submissions, version) {
  if (!submissions.length) return '';
  const latest = submissions[0];
  const form = booking.job_state === 'in_progress' && !latest.decision ? `
    <form method="post" action="/bookings/${booking.id}/review-closeout">${version}
      <input type="hidden" name="submissionId" value="${latest.id}">
      <label>Review note (required when sending back)<textarea name="detail" maxlength="500"></textarea></label>
      <button name="decision" value="approved">Approve and complete</button>
      <button name="decision" value="returned">Send back to crew</button>
    </form>` : '';
  return `<section class="panel"><h2>Cleaner closeout</h2>${form}<ol>${submissions.map(item => `<li>
    <strong>${item.decision === 'approved' ? 'Approved' : item.decision === 'returned' ? 'Sent back' : 'Submitted'}</strong>
    · ${escape(item.submitted_by)} · ${escape(formatEastern(item.submitted_at))}
    <p>Agreed scope, walkthrough and site security confirmed.</p>
    ${item.notes ? `<p class="notes">${escape(item.notes)}</p>` : ''}
    ${item.reviewed_by ? `<p>Reviewed by ${escape(item.reviewed_by)} · ${escape(formatEastern(item.reviewed_at))}</p>` : ''}
    ${item.review_notes ? `<p class="notes">${escape(item.review_notes)}</p>` : ''}
    </li>`).join('')}</ol></section>`;
}

export function bookingPage(booking, quote, customer, history = [], site, recovery, crews = [], acknowledgment, invoice, closeouts = [], preparation, areas = []) {
  const version = `<input type="hidden" name="version" value="${booking.version}">`;
  const actions = booking.job_state === 'scheduled' ? `
    <p><a href="/bookings/${booking.id}/coverage">Find replacement crew for this time</a></p>
    <form method="post" action="/bookings/${booking.id}/reschedule">
      ${version}${slotFields(booking, recovery?.fields, crews)}<button>Reschedule</button></form>
    <form method="post" action="/bookings/${booking.id}/cancel">
      ${version}<button>Cancel booking</button></form>
    <form method="post" action="/bookings/${booking.id}/start">${version}<button>Start job</button></form>`
    : booking.job_state === 'in_progress' ? `${closeouts.length ? '' : `<form method="post" action="/bookings/${booking.id}/complete">
      ${version}<label>Completion note <textarea name="detail" maxlength="500"></textarea></label>
      <button>Complete job</button></form>`}
      <form method="post" action="/bookings/${booking.id}/interrupt">
      ${version}<label>Why did the job stop? <textarea name="detail" maxlength="500" required>${escape(recovery?.detail ?? '')}</textarea></label>
      <button>Stop without completing</button></form>` : '';
  const estimate = quote.revisions.find(item => item.number === quote.decision.revision).estimate;
  return layout(quote.title, `<p><a href="/customers/${customer.id}">${escape(customer.name)}</a>
    · ${escape((site ?? customer).reference)}</p><p><a href="/quotes/${quote.id}">Accepted quote revision ${quote.decision.revision}</a></p>
    <p><a href="/schedule?day=${escape(booking.day)}">${escape(booking.day)}</a> ·
    ${time(booking.start_minute)}–${time(booking.end_minute)} Eastern · <span class="tag">${jobLabel(booking.job_state)}</span></p>
    <p>Crew: <strong>${escape(booking.crew_name)}</strong> · <a href="/bookings/${booking.id}/files">Job files</a> · <a href="/bookings/${booking.id}/handoffs">Handoffs</a> · <a href="/bookings/${booking.id}/readiness">Readiness</a></p>
    ${booking.job_state === 'scheduled' ? `<p>${acknowledgment ?
      'Crew acknowledged · ' + escape(formatEastern(acknowledgment.acknowledged_at)) : 'Awaiting crew acknowledgment'}</p>` : ''}
    <div class="grid"><section class="panel"><h2>Accepted scope</h2>
    <p>${escape(SERVICE_LABELS[estimate.scope.service])} · ${estimate.scope.squareFeet} sq ft ·
    ${estimate.scope.bathrooms} bathrooms · ${money(estimate.totalCents)}</p></section>
    <section class="panel"><h2>Service instructions</h2>
    <p class="muted">${site ? 'Saved at booking.' : 'Current customer details. This older job has no saved site snapshot.'}</p>
    <p class="notes">${escape((site ?? customer).access_notes || 'No access instructions.')}</p>
    <p class="notes">${escape((site ?? customer).service_notes || 'No service notes.')}</p></section></div>
    ${preparationPanel(preparation)}${bookingAreasPanel(areas)}${bookingError(recovery)}${actions}${closeoutReview(booking, closeouts, version)}${invoiceSection(booking, invoice, estimate, quote.decision.revision)}<h2>Job history</h2>${history.length ? `<ul>${history.map(item => `<li>
      <strong>${escape(item.kind)}</strong> · ${escape(formatEastern(item.occurred_at))}
      ${item.detail ? `<p class="notes">${escape(item.detail)}</p>` : ''}</li>`).join('')}</ul>`
      : '<p>No events recorded for this booking.</p>'}`);
}

// The payment panel: the recorded payment, or the form to record one. The server refuses a second
// payment whatever this page showed when it was loaded.
function paymentSection(invoice, { error = '', values = {}, today = '' }) {
  const alert = error ? `<p role="alert">${escape(error)}</p>` : '';
  if (invoice.status === 'paid') {
    return `<section class="panel"><h2>Payment</h2>${alert}<p><strong>Paid in full</strong> · ${money(invoice.paid_cents)}
      · ${escape(PAYMENT_METHODS[invoice.payment_method] ?? invoice.payment_method)} · received ${escape(invoice.paid_on)}</p>
      <p class="muted">Recorded by ${escape(invoice.payment_recorded_by)} · ${escape(formatEastern(invoice.payment_recorded_at))}</p></section>`;
  }
  const method = values.method ?? '';
  return `<section class="panel"><h2>Record payment</h2>${alert}
    <p>Record a full payment of ${money(invoice.total_cents)}. The invoice total does not change.</p>
    <form method="post" action="/invoices/${invoice.id}/payment">
    <label>Date received <input type="date" name="paidOn" required max="${escape(today)}"
      value="${escape(values.paidOn ?? today)}"></label>
    <label>Payment method <select name="method" required><option value="">Choose a method</option>${
      Object.entries(PAYMENT_METHODS).map(([key, label]) =>
        `<option value="${key}"${key === method ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
    <button>Record full payment of ${money(invoice.total_cents)}</button></form></section>`;
}

export function invoicePage(invoice, { notice = '', ...payment } = {}) {
  const rows = invoice.lines.map(line => `<tr><td>${escape(line.label)}</td>
    <td class="amount">${money(line.cents)}</td></tr>`).join('');
  return layout('Invoice ' + invoice.number, `
    ${notice ? `<p role="status">${escape(notice)}</p>` : ''}
    <p>${invoiceStatus(invoice)} · Issued ${escape(formatEastern(invoice.created_at))}${invoice.created_by ? ' by ' + escape(invoice.created_by) : ''}
    · <a href="/invoices">All invoices</a></p>
    <div class="grid"><section class="panel"><h2>Bill to</h2>
    <p><a href="/customers/${invoice.customer_id}">${escape(invoice.customer_name)}</a></p>
    <p>Service location: ${escape(invoice.site_reference)}</p></section>
    <section class="panel"><h2>Job</h2>
    <p><a href="/bookings/${invoice.booking_id}">${escape(invoice.title)}</a> · completed job on ${escape(invoice.service_day)}</p>
    <p>${escape(SERVICE_LABELS[invoice.service] ?? invoice.service)} · ${invoice.square_feet} sq ft ·
    ${invoice.bathrooms} bathrooms</p>
    <p><a href="/quotes/${invoice.quote_id}">Accepted quote revision ${invoice.revision}</a> · ${escape(invoice.rate_version)}</p>
    </section></div>
    <table class="lines"><thead><tr><th>Item</th><th class="amount">Amount</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><th>Total</th><th class="amount">${money(invoice.total_cents)}</th></tr></tfoot></table>
    ${paymentSection(invoice, payment)}`);
}

// Whole cents to the plain dollar text used in form inputs, e.g. 17 -> "0.17", 1800 -> "18.00".
const dollars = cents => Math.floor(cents / 100) + '.' + String(cents % 100).padStart(2, '0');

function rateList(profile) {
  return `<ul>${Object.entries(SERVICE_LABELS).map(([key, label]) => `<li>${label} ·
    ${money(profile.services[key].squareFootCents)} per sq ft · ${money(profile.services[key].minimumCents)} minimum</li>`)
    .join('')}<li>Bathrooms · ${money(profile.bathroomCents)} each</li></ul>`;
}

// The rate management page. `values` holds the publish form's fields: the active rates by default,
// or exactly what was submitted when a submission is rejected.
export function ratesPage({ active, profiles, errors = [], notice = '', values }) {
  const expected = `<input type="hidden" name="expected" value="${escape(active.version)}">`;
  const field = (name, label) => `<label>${label} <input name="${name}" inputmode="decimal" required
    maxlength="12" value="${escape(values[name] ?? '')}"></label>`;
  const versions = [...profiles].reverse().map(profile => `<article>
    <h3>${escape(profile.version)}${profile.version === active.version ? ' · active' : ''}</h3>
    <p>Published ${escape(profile.createdAt)}</p>${rateList(profile)}
    ${profile.version === active.version ? '' : `<form method="post" action="/rates/activate">${expected}
      <input type="hidden" name="version" value="${escape(profile.version)}">
      <button>Activate ${escape(profile.version)}</button></form>`}</article>`).join('');
  return layout('Rates', `
    ${notice ? `<p role="status"><strong>${escape(notice)}</strong></p>` : ''}
    ${errors.length ? `<div role="alert"><p><strong>Nothing was changed.</strong></p>
      <ul>${errors.map(error => `<li>${escape(error)}</li>`).join('')}</ul></div>` : ''}
    <h2>Active pricing · ${escape(active.version)}</h2>
    <p>Active since ${escape(active.activatedAt)}. New quotes and revisions use these rates.
      Saved revisions keep the rates they were priced with.</p>
    ${rateList(active)}
    <h2>Publish a new version</h2>
    <form method="post" action="/rates">${expected}
      <p>Published versions cannot be changed later. Enter amounts in dollars with at most 2 decimal places.</p>
      <label>Version name <input name="version" required maxlength="40" value="${escape(values.version ?? '')}"
        placeholder="2026-spring"></label>
      <small>Letters, digits, dots, dashes, or underscores.</small>
      ${field('bathroom', 'Price per bathroom ($)')}
      ${Object.entries(SERVICE_LABELS).map(([key, label]) => `<fieldset><legend>${label}</legend>
        ${field(key + 'Rate', 'Price per sq ft ($)')}${field(key + 'Minimum', 'Minimum ($)')}</fieldset>`).join('')}
      <label><input type="checkbox" name="activate" value="yes"${values.activate === 'yes' ? ' checked' : ''}>
        Activate immediately for new quotes</label>
      <button>Publish version</button>
    </form>
    <h2>Published versions</h2>
    ${versions}`);
}

// The publish form's default values: the active profile's rates as dollar text.
export function rateFormValues(profile) {
  const values = { bathroom: dollars(profile.bathroomCents) };
  for (const key of Object.keys(SERVICE_LABELS)) {
    values[key + 'Rate'] = dollars(profile.services[key].squareFootCents);
    values[key + 'Minimum'] = dollars(profile.services[key].minimumCents);
  }
  return values;
}

function jobLabel(state) {
  return { scheduled: 'Scheduled', cancelled: 'Cancelled',
    in_progress: 'In progress', completed: 'Completed' }[state] ?? 'Unknown';
}

function jobList(jobs) {
  return jobs.length ? `<ul>${jobs.map(job => `<li><a href="/bookings/${job.id}">${escape(job.title)}</a>
    <div class="muted">${escape(job.day)} · ${time(job.start_minute)}${job.name ? ' · ' + escape(job.name) : ''}</div>
    <span class="tag">${jobLabel(job.job_state)}</span>${job.invoice_id ? ` · Invoice
    <a href="/invoices/${job.invoice_id}">${escape(job.invoice_number)}</a> ${invoiceStatus({ status: job.invoice_status })}`
      : ''}</li>`).join('')}</ul>` : '<p>No jobs.</p>';
}

const INVOICE_STATUS_LABELS = { unpaid: 'Unpaid', paid: 'Paid' };
const invoiceStatus = invoice => `<span class="tag">${INVOICE_STATUS_LABELS[invoice.status] ?? 'Unknown'}</span>`;

// One invoice in a list. The register and customer history use the same rows and the same link.
function invoiceRows(invoices, { showCustomer = true } = {}) {
  return invoices.map(invoice => `<tr>
    <td><a href="/invoices/${invoice.id}">${escape(invoice.number)}</a></td>
    ${showCustomer ? `<td><a href="/customers/${invoice.customer_id}">${escape(invoice.customer_name)}</a>${
      invoice.current_customer_name !== invoice.customer_name
        ? `<div class="muted">Now ${escape(invoice.current_customer_name)}</div>` : ''}</td>` : ''}
    <td><a href="/bookings/${invoice.booking_id}">${escape(invoice.title)}</a></td>
    <td>${escape(invoice.service_day)}</td>
    <td class="amount">${money(invoice.total_cents)}</td><td>${invoiceStatus(invoice)}${invoice.paid_on
      ? `<div class="muted">${escape(invoice.paid_on)}</div>` : ''}</td></tr>`).join('');
}

function invoiceTable(invoices, options = {}) {
  const { showCustomer = true } = options;
  return `<table class="lines register"><thead><tr><th>Invoice</th>${showCustomer ? '<th>Customer</th>' : ''}
    <th>Job</th><th>Service date</th><th class="amount">Total</th><th>Status</th></tr></thead>
    <tbody>${invoiceRows(invoices, options)}</tbody></table>`;
}

const STATUS_FILTERS = { all: 'All', unpaid: 'Unpaid', paid: 'Paid' };

// The invoice register. `total` is how many invoices exist at all, so an empty result can say
// whether nothing matched or nothing has been invoiced yet.
export function invoicesPage(invoices, { query = '', status = 'all', total = 0 } = {}) {
  const link = value => '/invoices?' + new URLSearchParams({ ...(query ? { q: query } : {}), status: value });
  const filters = Object.entries(STATUS_FILTERS).map(([value, label]) => value === status
    ? `<strong aria-current="true">${label}</strong>` : `<a href="${escape(link(value))}">${label}</a>`).join(' · ');
  const kind = status === 'all' ? 'invoices' : status + ' invoices';
  let results;
  if (invoices.length) {
    const sum = invoices.reduce((cents, invoice) => cents + invoice.total_cents, 0);
    results = `<p role="status">${invoices.length} ${invoices.length === 1 ? kind.replace(/s$/, '') : kind}
      · ${money(sum)}${query ? ` matching “${escape(query)}”` : ''}</p>${invoiceTable(invoices)}`;
  } else if (!total) {
    results = '<p role="status">No invoices yet. Open a completed booking and choose Create invoice.</p>';
  } else {
    results = `<p role="status">No ${kind}${query ? ` match “${escape(query)}”` : ''}.</p>
      <p>Search by customer name or invoice number, such as INV-000001.
      <a href="/invoices">Show all invoices</a></p>`;
  }
  return layout('Invoices', `<form method="get" action="/invoices">
    <label>Customer name or invoice number <input name="q" maxlength="80" value="${escape(query)}"></label>
    <label>Payment status <select name="status">${Object.entries(STATUS_FILTERS).map(([value, label]) =>
      `<option value="${value}"${value === status ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
    <button>Search</button></form>
    <p>Show: ${filters}</p>${results}`);
}

function quoteList(quotes, now) {
  return quotes.length ? `<ul>${quotes.map(quote => `<li><a href="/quotes/${quote.id}">${escape(quote.title)}</a>
    · ${escape(quote.name)} · ${quote.status !== 'draft' ? escape(quote.status) :
      isExpired(quote.expires_at, now) ? 'Expired' : 'Awaiting decision'}</li>`).join('')}</ul>`
    : '<p>No quotes.</p>';
}

export function quotesPage(quotes, now) {
  return layout('Quotes', `<p>Open a quote to check its scope, revisions and decision.</p>
    <p><a href="/customers">Find a customer to create a quote</a></p><section class="panel">${quoteList(quotes, now)}</section>`);
}

export function todayPage(day, jobs, overdue, quotes, now, attention = []) {
  return layout('Today', `<p class="muted">${escape(day)} · Eastern time</p>
    <p><a href="/customers">Find a customer</a> · <a href="/schedule?day=${day}">Open schedule</a></p>
    <section class="panel"><h2>Needs attention</h2>
    ${attention.length ? `<ul>${attention.map(job => `<li><a href="/bookings/${job.id}">${escape(job.title)}</a>
      · ${escape(job.day)} · ${escape(job.reason)}</li>`).join('')}</ul>` : '<p>No closeouts or invoices need attention.</p>'}</section>
    <div class="grid"><section class="panel"><h2>Today’s jobs</h2>${jobList(jobs)}</section>
    <section class="panel"><h2>Unfinished earlier jobs</h2>${jobList(overdue)}</section>
    <section class="panel"><h2>Quotes needing a decision</h2>${quoteList(quotes, now)}</section></div>`);
}

export function settingsPage() {
  return layout('Settings', '<section class="panel"><h2>AYC Operations</h2><p>Eastern time · 8 AM to 6 PM</p><p><a href="/rates">Manage pricing rates</a></p></section>');
}

export function crewsPage(crews, error) {
  return layout('Crews', `${error ? bookingError({ message: error }) : ''}
    <section class="panel"><h2>Crew roster</h2><ul>${crews.map(crew =>
      `<li><a href="/crews/${crew.id}/calendar">${escape(crew.name)}</a> · Crew ID ${crew.id}</li>`).join('')}</ul></section>
    <form method="post" action="/crews"><label>Crew name <input name="name" maxlength="80" required></label>
      <button>Add crew</button></form>`);
}

function cleanerCloseout(job, day, recovery) {
  if (job.decision === 'approved') return '<p class="tag">Closeout approved</p>';
  if (job.job_state === 'completed') return '<p class="tag">Completed</p>';
  if (job.closeout_id && !job.decision) return '<p class="tag">Awaiting dispatcher review</p>';
  return `${job.decision === 'returned' ? `<p>Sent back: ${escape(job.review_notes)}</p>` : ''}
    <form method="post" action="/cleaner/closeout">
      <input type="hidden" name="bookingId" value="${job.id}">
      <input type="hidden" name="version" value="${job.version}">
      <input type="hidden" name="day" value="${escape(day)}">
      <fieldset><legend>Closeout checklist</legend>
      ${Object.entries(CLOSEOUT_CHECKS).map(([key, label]) => `<label><input type="checkbox" name="${key}" value="yes"
        ${recovery?.checks[key] === 'yes' ? 'checked' : ''} required> ${escape(label)}</label>`).join('')}</fieldset>
      <label>Notes for dispatch<textarea name="notes" maxlength="500">${escape(recovery?.notes ?? '')}</textarea></label>
      <button>Submit closeout</button>
    </form>`;
}

export function cleanerPage(crews, crewId, day, jobs, restricted = false, error, recovery) {
  return layout('Cleaner workspace', `<p class="muted">${restricted ? 'Assigned crew' : 'Local crew preview'} · Eastern time</p>
    <form method="get" action="/cleaner">
      ${restricted ? '' : `<label>Crew <select name="crew">${crews.map(crew =>
        `<option value="${crew.id}"${crew.id === crewId ? ' selected' : ''}>${escape(crew.name)}</option>`).join('')}</select></label>`}
      <label>Day <input type="date" name="day" value="${escape(day)}" required></label>
      <button>Show jobs</button>
    </form>
    ${error ? bookingError({ message: error }) : ''}
    ${jobs.length ? jobs.map(job => `<article><h2>${escape(job.title)}</h2>
      <p>${time(job.start_minute)}–${time(job.end_minute)} · ${escape(job.reference ?? 'No saved site reference')}</p>
      ${job.job_state !== 'completed' && (job.access_notes || job.service_notes) ? `<details>
        <summary>Job instructions</summary>
        ${job.access_notes ? `<p class="notes"><strong>Access:</strong> ${escape(job.access_notes)}</p>` : ''}
        ${job.service_notes ? `<p class="notes"><strong>Service:</strong> ${escape(job.service_notes)}</p>` : ''}
      </details>` : ''}
      ${restricted ? `<p><a href="/cleaner/assignments/${job.id}">Open assignment</a> · <a href="/bookings/${job.id}/handoffs">Job handoffs</a></p>` : ''}
      ${preparationPanel(job.preparation)}${bookingAreasPanel(job.areas ?? [])}
      ${job.job_state !== 'scheduled' ? (restricted ? cleanerCloseout(job, day, recovery?.id === job.id ? recovery : undefined) : `<p>${jobLabel(job.job_state)}</p>`) : job.acknowledged_at ? '<p class="tag">Acknowledged</p>' : `
      <form method="post" action="/cleaner/acknowledge">
        <input type="hidden" name="crewId" value="${crewId}">
        <input type="hidden" name="bookingId" value="${job.id}">
        <input type="hidden" name="version" value="${job.version}">
        <button>Acknowledge job</button></form>`}</article>`).join('') : '<p>No jobs for this crew on this day.</p>'}
    ${restricted ? '<form method="post" action="/logout"><button>Sign out</button></form>' : ''}`, { restricted });
}

export function recurringPage(quote, crews, preview, fields) {
  const path = '/quotes/' + quote.id + '/recurring';
  const plan = preview?.plan;
  const values = preview?.values ?? fields;
  const cadence = values.cadence ?? 'biweekly';
  const status = plan ? (plan.paused ? 'Paused' : 'Active') : 'Preview only';
  const rows = preview?.visits.map(slot => {
    const booking = slot.visit?.booking_id;
    const result = booking ? `<a href="/bookings/${booking}">${jobLabel(slot.visit.job_state)}</a>`
      : slot.conflict ? 'Conflict · needs review' : 'Available';
    return `<li>${escape(slot.date)} · ${time(slot.start)}–${time(slot.end)} · ${result}</li>`;
  }).join('');
  const hidden = Object.entries(preview?.values ?? {}).filter(([key]) =>
    ['date', 'start', 'duration', 'crewId', 'cadence'].includes(key)).map(([key, value]) =>
    `<input type="hidden" name="${key}" value="${escape(value)}">`).join('');
  return layout('Recurring service', `<p><a href="/quotes/${quote.id}">${escape(quote.title)}</a> · ${status}</p>
    ${plan ? `<p>${escape(plan.cadence)} · ${escape(preview.assigned.name)} · ${plan.duration} minutes</p>` :
      `<form method="get" action="${path}">
        <label>Cadence <select name="cadence">${['weekly', 'biweekly', 'monthly'].map(option =>
          `<option${cadence === option ? ' selected' : ''}>${option}</option>`).join('')}</select></label>
        ${slotFields(null, values, crews)}<button>Preview four visits</button></form>`}
    ${rows ? `<section class="panel"><h2>Planned visits</h2><ul>${rows}</ul></section>` : ''}
    ${preview && !plan?.paused ? `<form method="post" action="${path}">${hidden}
      <button name="action" value="confirm">${plan ? 'Recheck and book available visits' : 'Confirm available visits'}</button>
    </form>` : ''}
    ${plan ? `<form method="post" action="${path}"><button name="action" value="${plan.paused ? 'resume' : 'pause'}">
      ${plan.paused ? 'Resume plan' : 'Pause plan'}</button></form>` : ''}`);
}

export function planningPage(scenarios, { editing, id, action, fields, error, forecastMonths }) {
  const editor = editing ? `
    <form method="post" action="${action}">
      <h2>${id ? 'Edit scenario' : 'New scenario'}</h2>
      <label>Scenario name <input name="name" value="${escape(fields.name ?? '')}" required maxlength="80"></label>
      <div class="grid planning-fields">${planningGroups.map(group => `<fieldset>
        <legend>${escape(group.title)}</legend>
        ${group.fields.map(field => `<label>${escape(field.label)} <input type="number" name="${field.key}"
          min="${field.money ? 0 : field.min}" ${field.money ? 'step="0.01"' : `max="${field.max}" step="1"`}
          value="${escape(fields[field.key] ?? '')}" required></label>`).join('')}
      </fieldset>`).join('')}</div>
      <p><button>Save scenario</button> · <a href="/planning">Back to scenarios</a></p>
    </form>` : '';
  return layout('Growth planning', `<p>Save assumptions for a cleaning business growth plan. Planning scenarios are separate from customer and job records.</p>
    ${error ? bookingError({ message: error }) : ''}
    <form method="post" action="/planning/forecast-length">
      <label for="forecast-months">Forecast length</label>
      <select id="forecast-months" name="months" aria-describedby="forecast-length-help">
        ${forecastLengths.map(months => `<option value="${months}"${months === forecastMonths ? ' selected' : ''}>${months} months</option>`).join('')}
      </select>
      <button>Save forecast length</button>
      <p id="forecast-length-help" class="muted">This setting applies to all planning scenarios.</p>
    </form>
    <section class="panel">
      <h2>Scenarios</h2>
      ${scenarios.length ? `<ul>${scenarios.map(scenario => `<li>
        <a href="/planning/${scenario.id}" ${scenario.id === id ? 'aria-current="page"' : ''}>${escape(scenario.name)}</a>
        · ${scenario.monthlyLeads} leads per month
      </li>`).join('')}</ul>` : '<p>No scenarios saved yet.</p>'}
      <a href="/planning/new">New scenario</a>
    </section>
    ${editor}
    <details class="panel"><summary>Example: first-clean contribution</summary>
      <p>With 20 leads at $15 each and 25% booking a first clean, you expect five first cleans.
      At $206 per clean, that gives $1,030 in revenue. Three person-hours at $24 an hour
      plus $12 in supplies costs $84 per clean, or $420 total. After $300 in lead costs,
      $310 remains before recurring work and other business expenses.</p>
      <p>A two-person crew working two hours uses four person-hours. A repeat visit happens
      after the first clean and has its own price, time and supplies assumptions.</p>
    </details>`);
}

export function zonesPage(zones, error) {
  return layout('Service zones', `<p>Group properties for dispatch using a short zone name.
    Choose a zone on the customer’s service location. <a href="/territory">Open map and travel times</a>.</p>
    ${error ? bookingError({ message: error }) : ''}
    <section class="panel"><h2>Zones</h2>${zones.length ? `<ul>${zones.map(zone =>
      `<li><strong>${escape(zone.name)}</strong>${zone.description ? ' · ' + escape(zone.description) : ''}</li>`
    ).join('')}</ul>` : '<p>No zones added yet.</p>'}</section>
    <form method="post" action="/zones">
      <label>Zone name <input name="name" required maxlength="80"></label>
      <label>Description <textarea name="description" maxlength="500"></textarea></label>
      <button>Add zone</button>
    </form>`);
}

export function crewCalendarPage(calendar, error) {
  const { crew, date, day, week, jobs, openings, history } = calendar;
  const path = '/crews/' + crew.id + '/calendar';
  const dayField = `<input type="hidden" name="day" value="${escape(date)}">`;
  return layout(crew.name + ' calendar', `
    <p><a href="/crews">Crew roster</a> · <a href="/schedule?day=${escape(date)}">Day schedule</a></p>
    ${error ? bookingError({ message: error }) : ''}
    <form method="get" action="${path}"><label>Calendar date
      <input type="date" name="day" value="${escape(date)}" required></label><button>Open day</button>
    </form>
    <div class="grid">
      <section class="panel"><h2>Jobs and openings</h2>
        <p>${day.opens === day.closes ? 'Crew is off' : time(day.opens) + '–' + time(day.closes)} · Eastern</p>
        ${jobs.length ? `<ul>${jobs.map(job => `<li><a href="/bookings/${job.id}">${escape(job.title)}</a>
          · ${time(job.start_minute)}–${time(job.end_minute)} · ${jobLabel(job.job_state)}
          ${job.risk ? `<strong class="tag">${escape(job.risk)}</strong>` : ''}</li>`).join('')}</ul>` : '<p>No jobs that day.</p>'}
        <h3>Open time</h3>${openings.length ? `<ul>${openings.map(window =>
          `<li>${time(window.start)}–${time(window.end)}</li>`).join('')}</ul>` : '<p>No open time.</p>'}
      </section>
      <section class="panel"><h2>Time off and breaks</h2>
      ${day.blocks.length ? day.blocks.map(block => `<form method="post" action="${path}">
        ${dayField}<input type="hidden" name="block" value="${block.id}">
        <p>${time(block.starts)}–${time(block.ends)} · ${escape(block.reason)}</p>
        <button name="action" value="remove-time-off">Remove block</button>
      </form>`).join('') : '<p>No time off recorded.</p>'}
      <form method="post" action="${path}">
        ${dayField}
        <label><input type="checkbox" name="fullDay" value="yes"> All day</label>
        <label>Start <input type="time" name="from"></label>
        <label>End <input type="time" name="until"></label>
        <label>Reason <input name="reason" maxlength="200" required></label>
        <button name="action" value="time-off">Add time off</button>
      </form></section>
    </div>
    <section class="panel"><h2>Hours for this date</h2>
      <p>${day.override ? 'Date override: ' + escape(day.override.reason) : 'The crew follows its weekly hours today.'}
        Time-off blocks still apply.</p>
      <form method="post" action="${path}">
        ${dayField}
        <label><input type="checkbox" name="closed" value="yes"
          ${day.override && day.opens === day.closes ? 'checked' : ''}> Off all day</label>
        <label>Opens <input type="time" name="from" value="${clockField(day.opens)}"></label>
        <label>Closes <input type="time" name="until" value="${clockField(day.closes)}"></label>
        <label>Reason <input name="reason" required maxlength="200" value="${escape(day.override?.reason ?? '')}"></label>
        <button name="action" value="date-hours">Save date override</button>
        ${day.override ? '<button name="action" value="remove-date-hours" formnovalidate>Return to weekly hours</button>' : ''}
      </form>
    </section>
    ${history.length ? `<details class="panel"><summary>Calendar change history</summary><ol>${history.map(entry =>
      `<li><strong>${escape(entry.change)}</strong> · ${escape(entry.detail)} ·
        ${escape(formatEastern(entry.occurred_at))}${entry.actor ? ' · ' + escape(entry.actor) : ''}</li>`).join('')}</ol>
    </details>` : ''}
    <section class="panel"><h2>Weekly hours</h2>
      <p>Updating hours preserves existing bookings and marks affected jobs on their calendars.</p>
      <div class="grid">${week.map(item => `<form method="post" action="${path}">
        ${dayField}<input type="hidden" name="weekday" value="${item.index}">
        <h3>${escape(item.label)}</h3>
        <label><input type="checkbox" name="closed" value="yes"${item.opens === item.closes ? ' checked' : ''}> off</label>
        <label>Opens <input type="time" name="from" value="${clockField(item.opens)}"></label>
        <label>Closes <input type="time" name="until" value="${clockField(item.closes)}"></label>
        <button name="action" value="hours">Save ${escape(item.label)}</button>
      </form>`).join('')}</div>
    </section>`);
}

function dispatchAssignment(job, issue) {
  return `<li>
    <a href="/bookings/${job.id}">${escape(job.title)}</a>
    <span class="tag">${jobLabel(job.job_state)}</span>
    <p>${time(job.start_minute)}–${time(job.end_minute)} · ${escape(job.customer)}
      ${job.reference ? ' · ' + escape(job.reference) : ''}
      ${job.zone_name ? ' · ' + escape(job.zone_name) : ''}</p>
    ${issue?.unavailable ? `<p><strong>${escape(issue.unavailable)}</strong>
      · <a href="/bookings/${job.id}/coverage">Find replacement crew</a></p>` : ''}
    ${issue?.outsideWindow ? `<p>Preferred arrival: ${time(job.arrival_from)}–${time(job.arrival_until)}</p>` : ''}
    ${issue?.readiness ? `<p><a href="/bookings/${job.id}/readiness">${escape(issue.readiness)}</a></p>` : ''}
  </li>`;
}

export function dispatchBoardPage(board, filter) {
  const { date, columns, jobs, issues } = board;
  return layout('Dispatch board', `
    <p>${jobs.length} bookings · ${issues.length} need attention · Eastern time</p><p><a href="/handoffs">Open handoff inbox</a> · <a href="/coverage?day=${escape(date)}">Weekly coverage</a> · <a href="/work-packet?day=${escape(date)}">Printable work packet</a> · <a href="/dispatch/review?day=${escape(date)}">Review day</a> · <a href="/open-slots?day=${escape(date)}">Find an opening</a></p>
    <form method="get" action="/dispatch">
      <label>Day <input type="date" name="day" value="${escape(date)}" required></label>
      <label>Show <select name="view"><option value="all">All crews</option>
        <option value="issues"${filter === 'issues' ? ' selected' : ''}>Needs attention</option></select></label>
      <button>Update view</button>
    </form>
    ${filter === 'issues' ? `<section class="panel"><h2>At-risk bookings</h2>
      ${issues.length ? `<ul class="dispatch-list">${issues.map(job => dispatchAssignment(job, job)).join('')}</ul>`
        : '<p>No bookings need attention for this date.</p>'}</section>` : `
      <div class="grid dispatch-columns">${columns.map(crew => `<section class="panel">
        <h2>${escape(crew.name)}</h2>
        <p><a href="/crews/${crew.id}/calendar?day=${escape(date)}">Manage hours for this day</a></p>
        <h3>Open time</h3>
        <p>${crew.openings.length ? crew.openings.map(item => time(item.start) + '–' + time(item.end)).join(' · ')
          : 'No open time'}</p>
        <h3>Assignments</h3>
        ${crew.assignments.length ? `<ul class="dispatch-list">${crew.assignments.map(job =>
          dispatchAssignment(job, crew.issues.find(issue => issue.id === job.id))).join('')}</ul>`
          : '<p>No scheduled work for this crew.</p>'}
      </section>`).join('')}</div>`}
  `);
}

function propertyGrid(pins) {
  const coordinates = Array.from({ length: gridSize }, (_, index) => index + 1);
  return `<div class="table-scroll"><table class="lines map-grid">
    <caption>Fictional property map. Columns run left to right and rows top to bottom.</caption>
    <thead><tr><th scope="col">Row</th>${coordinates.map(n => `<th scope="col">${n}</th>`).join('')}</tr></thead>
    <tbody>${coordinates.map(row => `<tr><th scope="row">${row}</th>${coordinates.map(column => {
      const cell = pins.filter(pin => pin.row_number === row && pin.column_number === column);
      return `<td>${cell.map(pin => `<a href="/customers/${pin.customer_id}">${escape(pin.reference)}</a>`).join('<br>')}</td>`;
    }).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
}

function travelTable(zones, times) {
  const minuteLookup = new Map(times.map(row => [row.from_zone + ':' + row.to_zone, row.minutes]));
  return `<div class="table-scroll"><table class="lines register">
    <caption>Estimated travel minutes from each row to each column</caption>
    <thead><tr><th scope="col">From / to</th>${zones.map(zone => `<th scope="col">${escape(zone.name)}</th>`).join('')}</tr></thead>
    <tbody>${zones.map(from => `<tr><th scope="row">${escape(from.name)}</th>${zones.map(to =>
      `<td>${minuteLookup.get(from.id + ':' + to.id) ?? '—'}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

export function territoryPage(zones, pins, times, error) {
  const options = zones.map(zone => `<option value="${zone.id}">${escape(zone.name)}</option>`).join('');
  return layout('Territory', `<p><a href="/zones">Manage zones</a> · <a href="/customers">Find properties</a></p>
    ${error ? bookingError({ message: error }) : ''}
    <section class="panel"><h2>Property map</h2>${propertyGrid(pins)}</section>
    <section class="panel"><h2>Travel times</h2>${zones.length ? `${travelTable(zones, times)}
      <p>Times are directional. A dash means no time has been entered.</p>
      <form action="/territory/travel" method="post">
        <label>From <select name="from">${options}</select></label>
        <label>To <select name="to">${options}</select></label>
        <label>Minutes <input type="number" name="minutes" min="0" max="360"></label>
        <p>Leave minutes blank to remove this entry.</p>
        <button>Save travel time</button>
      </form>` : '<p>Add service zones to record travel times.</p>'}</section>`);
}

function preparationPanel(preparation) {
  if (!preparation || (!preparation.areas.length && !preparation.notes)) return '';
  return `<details class="panel"><summary>Work areas and preparation</summary>
    ${preparation.areas.length ? `<ul>${preparation.areas.map(area => `<li>${escape(area)}</li>`).join('')}</ul>` : ''}
    ${preparation.notes ? `<p class="notes">${escape(preparation.notes)}</p>` : ''}</details>`;
}

export function catalogPage(entries, error, inputs = {}) {
  return layout('Service preparation', `<p>Set a suggested booking duration and preparation
    notes for each service. New bookings copy the work areas and notes at the time of booking.</p>
    ${error ? bookingError({ message: error }) : ''}
    <div class="grid">${entries.map(item => {
      const current = inputs.service === item.service ? inputs : {
        duration: item.duration, areas: item.areas.join('\n'), notes: item.notes,
      };
      return `<form method="post" action="/catalog">
        <h2>${escape(SERVICE_LABELS[item.service])}</h2>
        ${item.updated_at ? `<p class="muted">Updated ${escape(formatEastern(item.updated_at))}
          ${item.actor ? ' · ' + escape(item.actor) : ''}</p>` : '<p class="muted">Default preparation</p>'}
        <input type="hidden" name="service" value="${escape(item.service)}">
        <label>Suggested duration <select name="duration">${serviceDurations.map(duration =>
          `<option value="${duration}"${duration === Number(current.duration) ? ' selected' : ''}>${duration} minutes</option>`
        ).join('')}</select></label>
        <label>Work areas, one per line <textarea name="areas" maxlength="800">${escape(current.areas ?? '')}</textarea></label>
        <label>Preparation notes <textarea name="notes" maxlength="500">${escape(current.notes ?? '')}</textarea></label>
        <button>Save preparation</button>
      </form>`;
    }).join('')}</div>`);
}

export function jobFilesPage(booking, files, error) {
  const path = '/bookings/' + booking.id + '/files';
  const active = files.filter(file => !file.removed_at);
  const removed = files.filter(file => file.removed_at);
  return layout('Job files', `
    <p><a href="/bookings/${booking.id}">Back to booking</a> · ${escape(booking.day)} · Dispatcher access</p>
    ${error ? bookingError({ message: error }) : ''}
    <section class="panel"><h2>Staff images</h2>
      ${active.length ? `<div class="grid">${active.map(file => `<article>
        <h3>${escape(file.label)}</h3>
        <a href="${path}/${file.id}"><img class="file-preview" loading="lazy"
          src="${path}/${file.id}" alt="${escape(file.label)}"></a>
        ${file.notes ? `<p class="notes">${escape(file.notes)}</p>` : ''}
        <p class="muted">${escape(file.uploaded_by)} · ${escape(formatEastern(file.uploaded_at))}
          · ${Math.ceil(file.byte_size / 1024)} KB</p>
        <form method="post" action="${path}/${file.id}/remove"><button>Remove image</button></form>
      </article>`).join('')}</div>` : '<p>No images attached to this job.</p>'}</section>
    <form method="post" action="${path}" enctype="multipart/form-data">
      <h2>Add a staff image</h2>
      <label>Label <input name="label" required maxlength="80"></label>
      <label>Internal notes <textarea name="notes" maxlength="500"></textarea></label>
      <label>PNG or JPEG, up to 512 KB <input type="file" name="image" accept="image/png,image/jpeg" required></label>
      <button>Upload image</button>
    </form>
    ${removed.length ? `<details class="panel"><summary>Removed images</summary><ul>${removed.map(file =>
      `<li>${escape(file.label)} · Removed by ${escape(file.removed_by)} · ${escape(formatEastern(file.removed_at))}</li>`
    ).join('')}</ul></details>` : ''}
  `);
}

function requestRows(records) {
  return `<div class="table-scroll"><table class="lines register">
    <thead><tr><th scope="col">Request</th><th scope="col">Customer and site</th>
      <th scope="col">Preferred day</th><th scope="col">Status</th></tr></thead>
    <tbody>${records.map(record => `<tr>
      <th scope="row"><a href="/requests/${record.id}">${escape(record.title)}</a></th>
      <td>${escape(record.customer_name)} · ${escape(record.location_name)}</td>
      <td>${escape(record.preferred_day ?? 'Flexible')}</td>
      <td>${escape(requestLabels[record.status])}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

export function requestListPage(records, { status, query }) {
  return layout('Service intake', `<p><a href="/customers">Choose a customer to record a request</a></p>
    <form method="get" action="/requests">
      <label>Search <input name="q" maxlength="80" value="${escape(query)}"></label>
      <label>Status <select name="status">${[...requestStatuses, 'all'].map(value =>
        `<option value="${value}"${status === value ? ' selected' : ''}>${requestLabels[value] ?? 'All'}</option>`
      ).join('')}</select></label>
      <button>Filter requests</button>
    </form>
    ${records.length ? requestRows(records) : '<p>No service requests match this view.</p>'}`);
}

function requestFieldset(locations, fields) {
  return `<label>Title <input name="title" value="${escape(fields.title ?? '')}" required maxlength="80"></label>
    <label>Service location <select name="locationId">${locations.map(site =>
      `<option value="${site.id}"${String(site.id) === String(fields.locationId) ? ' selected' : ''}>
      ${escape(site.reference)}</option>`).join('')}</select></label>
    ${scopeFields(fields)}
    <label>Preferred day <input type="date" name="preferredDay" value="${escape(fields.preferredDay ?? '')}"></label>
    <label>Source <select name="source">${Object.entries(requestSources).map(([key, name]) =>
      `<option value="${key}"${fields.source === key ? ' selected' : ''}>${escape(name)}</option>`
    ).join('')}</select></label>
    <label>Request notes <textarea name="description" maxlength="1000">${escape(fields.description ?? '')}</textarea></label>`;
}

export function requestNewPage(customer, locations, error, fields = {}) {
  return layout('New service request', `<p><a href="/customers/${customer.id}">${escape(customer.name)}</a></p>
    ${error ? bookingError({ message: error }) : ''}
    <form method="post" action="/customers/${customer.id}/requests/new">
      ${requestFieldset(locations, fields)}<button>Save request</button>
    </form>`);
}

export function requestDetailPage(record, locations, events, error, inputs) {
  const path = '/requests/' + record.id;
  const version = `<input type="hidden" name="version" value="${record.version}">`;
  const values = inputs ?? { title: record.title, locationId: record.location_id, service: record.service,
    squareFeet: record.square_feet, bathrooms: record.bathrooms, preferredDay: record.preferred_day,
    source: record.source, description: record.description };
  const actions = {
    open: `<div class="grid"><form method="post" action="${path}">${version}
      <h2>Update scope</h2>${requestFieldset(locations, values)}<button name="action" value="edit">Save changes</button>
      </form><section class="panel"><h2>Next action</h2>
      <form method="post" action="${path}">${version}
        <p>Draft pricing uses the currently active rate profile.</p>
        <button name="action" value="quote">Create draft quote</button>
      </form>
      <form method="post" action="${path}">${version}
        <label>Why close this request? <textarea name="reason" maxlength="500" required></textarea></label>
        <button name="action" value="close">Close without a quote</button>
      </form></section></div>`,
    closed: `<form method="post" action="${path}">${version}<button name="action" value="reopen">Reopen request</button></form>`,
    quoted: `<p><a href="/quotes/${record.quote_id}">Open draft quote and booking history</a></p>`,
  };
  return layout(record.title, `<p><a href="/requests">Service intake</a> ·
    <a href="/customers/${record.customer_id}">${escape(record.customer_name)}</a> ·
    ${escape(record.location_name)} · <span class="tag">${escape(requestLabels[record.status])}</span></p>
    ${error ? bookingError({ message: error }) : ''}
    <section class="panel"><h2>Requested service</h2>
    <p>${escape(SERVICE_LABELS[record.service])} · ${record.square_feet} sq ft · ${record.bathrooms} bathrooms</p>
    <p>${escape(record.preferred_day ?? 'Flexible date')} · ${escape(requestSources[record.source])}</p>
    ${record.description ? `<p class="notes">${escape(record.description)}</p>` : ''}</section>
    ${actions[record.status]}
    <section class="panel"><h2>Request history</h2><ol>${events.map(event => `<li>
      <strong>${escape(event.action)}</strong> · ${escape(formatEastern(event.occurred_at))}
      ${event.actor ? ' · ' + escape(event.actor) : ''}
      ${event.detail ? `<p class="notes">${escape(event.detail)}</p>` : ''}
    </li>`).join('')}</ol></section>`);
}

export function demoDaysPage(days) {
  return layout('Demo operating days', `<p>Use a fictional day to try a dispatcher workflow.
    Changes are kept while the demo server runs.</p>
    <div class="grid">${days.map(item => `<section class="panel"><h2>${escape(item.title)}</h2>
      <p>${escape(item.description)}</p><p>${escape(item.day)} ·
      <a href="/dispatch?day=${escape(item.day)}">Open dispatch board</a>
      ${item.key === 'commercial' ? ' · <a href="/requests">Open intake</a>' : ''}
      ${item.key === 'route' ? ' · <a href="/territory">Open territory</a>' : ''}</p>
    </section>`).join('')}</div>`);
}

function areaFields(fields) {
  return `<label>Area name <input name="name" maxlength="80" value="${escape(fields.name ?? '')}" required></label>
    <label>Type <select name="kind">${Object.entries(areaKinds).map(([value, label]) =>
      `<option value="${value}"${fields.kind === value ? ' selected' : ''}>${escape(label)}</option>`).join('')}</select></label>
    <label>Size in square feet <input type="number" name="squareFeet" min="1" max="99999"
      value="${escape(fields.squareFeet ?? fields.square_feet ?? '')}"></label>
    <label>Cleaning notes <textarea name="notes" maxlength="500">${escape(fields.notes ?? '')}</textarea></label>`;
}

function bookingAreasPanel(areas) {
  if (!areas.length) return '';
  return `<details class="panel"><summary>Property-specific work areas</summary><ul>
    ${areas.map(area => `<li><strong>${escape(area.name)}</strong>
      · ${escape(areaKinds[area.kind] ?? area.kind)}${area.squareFeet ? ' · ' + area.squareFeet + ' sq ft' : ''}
      ${area.notes ? `<p class="notes">${escape(area.notes)}</p>` : ''}</li>`).join('')}
    </ul></details>`;
}

export function siteAreasPage(customer, site, areas, error, inputs) {
  const path = `/customers/${customer.id}/locations/${site.id}/areas`;
  return layout('Work areas at ' + site.reference, `
    <p><a href="/customers/${customer.id}">${escape(customer.name)}</a></p>
    <p>New bookings copy active work areas into the job. Archiving a work area keeps it out of future bookings.</p>
    ${error ? bookingError({ message: error }) : ''}
    <div class="grid">${areas.map(area => {
      const fields = inputs?.action === 'edit' && Number(inputs.areaId) === area.id ? inputs : area;
      return `<form method="post" action="${path}">
        <h2>${escape(area.name)} ${area.archived ? '<span class="tag">Archived</span>' : ''}</h2>
        <input type="hidden" name="areaId" value="${area.id}">
        <input type="hidden" name="version" value="${area.version}">
        ${areaFields(fields)}
        <button name="action" value="edit">Save area</button>
        <button name="action" value="${area.archived ? 'restore' : 'archive'}" formnovalidate>
          ${area.archived ? 'Restore area' : 'Archive area'}</button></form>`;
    }).join('')}</div>
    <form method="post" action="${path}"><h2>Add a work area</h2>
      ${areaFields(inputs?.action === 'add' ? inputs : {})}<button name="action" value="add">Add area</button>
    </form>
  `);
}

export function handoffPage(board, account, error, fields = {}) {
  const { booking, title, items } = board;
  const cleaner = account.role === 'cleaner';
  const path = '/bookings/' + booking.id + '/handoffs';
  const back = cleaner ? '/cleaner?day=' + booking.day : '/bookings/' + booking.id;
  return layout('Handoffs · ' + title, `<p><a href="${back}">${cleaner ? 'Back to crew day' : 'Back to booking'}</a>
    ${cleaner ? '' : ' · <a href="/handoffs">Handoff inbox</a>'}</p>
    ${error ? bookingError({ message: error }) : ''}
    ${items.length ? items.map(item => `<article>
      <h2>${escape(item.subject)} <span class="tag">${item.closed_at ? 'Resolved' : 'Open'}</span></h2>
      <p>${escape(handoffKinds[item.kind])} · From ${escape(item.opened_by)}
        · ${escape(formatEastern(item.opened_at))}</p><p class="notes">${escape(item.detail)}</p>
      ${item.closed_at ? `<h3>Resolution</h3><p class="notes">${escape(item.reply)}</p>
        <p>${escape(item.closed_by)} · ${escape(formatEastern(item.closed_at))}</p>`
      : cleaner && item.from_role === 'cleaner' ? '<p>Waiting for dispatch.</p>' : `
        <form method="post" action="${path}">
          <input type="hidden" name="id" value="${item.id}"><input type="hidden" name="version" value="${item.version}">
          <label>Response <textarea name="reply" maxlength="1200" required>${fields.action === 'close' && Number(fields.id) === item.id ? escape(fields.reply ?? '') : ''}</textarea></label>
          <button name="action" value="close">Resolve handoff</button>
        </form>`}
    </article>`).join('') : '<p>No handoffs for this assignment.</p>'}
    ${['scheduled', 'in_progress'].includes(booking.job_state) ? `<form method="post" action="${path}">
      <h2>New handoff</h2>
      <input type="hidden" name="bookingVersion" value="${booking.version}">
      <label>Type <select name="kind">${Object.entries(handoffKinds).map(([value, label]) =>
        `<option value="${value}"${fields.kind === value ? ' selected' : ''}>${escape(label)}</option>`).join('')}</select></label>
      <label>Subject <input name="subject" maxlength="80" required value="${escape(fields.subject ?? '')}"></label>
      <label>Details <textarea name="detail" maxlength="1200" required>${escape(fields.detail ?? '')}</textarea></label>
      <button name="action" value="add">Add handoff</button>
    </form>` : '<p>The job is closed. You can still review its history.</p>'}`, { restricted: cleaner });
}

export function handoffInboxPage(items, filters) {
  const direction = [['all', 'All origins'], ['cleaner', 'From crew'], ['dispatcher', 'From dispatch']];
  const status = [['open', 'Open'], ['closed', 'Resolved'], ['all', 'All statuses']];
  const options = (entries, selected) => entries.map(([value, label]) =>
    `<option value="${value}"${selected === value ? ' selected' : ''}>${label}</option>`).join('');
  return layout('Dispatch handoff inbox', `<p><a href="/dispatch">Dispatch board</a></p>
    <form method="get" action="/handoffs">
      <label>Search job or subject <input name="q" maxlength="80" value="${escape(filters.query)}"></label>
      <label>Origin <select name="direction">${options(direction, filters.direction)}</select></label>
      <label>Status <select name="status">${options(status, filters.status)}</select></label>
      <button>Filter handoffs</button>
    </form>
    ${items.length ? `<ul class="dispatch-list">${items.map(item => `<li>
      <a href="/bookings/${item.booking_id}/handoffs">${escape(item.subject)}</a>
      · ${escape(item.job_title)} · ${escape(item.day)} · ${escape(item.crew_name)}
      · ${item.closed_at ? 'Resolved' : 'Open'}
      ${item.assigned_crew !== item.crew_id ? '<span class="tag">Crew reassigned</span>' : ''}
    </li>`).join('')}</ul>` : '<p>No matching handoffs.</p>'}`);
}

function hoursAndMinutes(value) {
  const hours = Math.floor(value / 60);
  return hours + 'h ' + (value % 60) + 'm';
}

function coverageRows(crew) {
  return crew.days.map(day => `<tr>
    <th scope="row"><a href="/dispatch?day=${day.date}">${day.date}</a></th>
    <td>${day.assignedJobs}</td><td>${hoursAndMinutes(day.scheduled)}</td><td>${hoursAndMinutes(day.free)}</td>
    <td>${day.blockedAssignments ? `<a href="/dispatch?view=issues&amp;day=${day.date}">${day.blockedAssignments}</a>` : '0'}</td>
    <td>${day.preferredWindowMisses}</td><td>${day.off ? 'Off' : 'Working'}</td>
  </tr>`).join('');
}

export function weeklyCoveragePage(report, crews, selected) {
  const filters = new URLSearchParams({ day: report.selected });
  if (selected) filters.set('crew', String(selected));
  const totals = report.totals;
  return layout('Weekly crew coverage', `<p><a href="/dispatch?day=${report.selected}">Return to dispatch</a></p>
    <form method="get" action="/coverage">
      <label>Week containing <input type="date" name="day" required value="${report.selected}"></label>
      <label>Crew <select name="crew"><option value="">All crews</option>
        ${crews.map(crew => `<option value="${crew.id}"${crew.id === selected ? ' selected' : ''}>${escape(crew.name)}</option>`).join('')}
      </select></label>
      <button>Show coverage</button> · <a href="/coverage.csv?${escape(filters.toString())}">Download CSV</a>
    </form>
    <section class="panel"><h2>${report.start} to ${report.end}</h2>
      <p>${totals.assignedJobs} assignments · ${hoursAndMinutes(totals.scheduled)} assigned ·
      ${hoursAndMinutes(totals.free)} open · ${totals.blockedAssignments} crew conflicts</p>
      <p>Assigned time includes completed jobs and any jobs still assigned during time off.
        Open time excludes time off, breaks, and bookings.</p>
    </section>
    ${report.crews.map(crew => `<section class="panel"><h2>${escape(crew.name)}</h2>
      <div class="table-scroll"><table class="lines register">
        <thead><tr><th scope="col">Day</th><th scope="col">Jobs</th><th scope="col">Assigned</th>
          <th scope="col">Open</th><th scope="col">Conflicts</th>
          <th scope="col">Preference misses</th><th scope="col">Hours</th></tr></thead>
        <tbody>${coverageRows(crew)}</tbody>
      </table></div>
    </section>`).join('')}`);
}

const readinessLabels = { ready: 'Ready', blocked: 'Blocked', not_needed: 'Not needed' };

function readinessHistory(history) {
  return `<section class="panel"><h2>Check history</h2>
    ${history.length ? `<ol>${history.map(row => `<li>
      <strong>${escape(row.reviewed_by)}</strong> · ${escape(formatEastern(row.reviewed_at))}
      · Booking version ${row.booking_version}<ul>${Object.entries(row.checks).map(([key, value]) =>
        `<li>${escape(readinessChecks[key] ?? key)} · ${escape(readinessLabels[value] ?? value)}</li>`).join('')}</ul>
      ${row.notes ? `<p class="notes">${escape(row.notes)}</p>` : ''}</li>`).join('')}</ol>`
    : '<p>No readiness checks yet.</p>'}</section>`;
}

export function readinessPage({ booking, history, contact, site }, error, inputs) {
  const current = history[0];
  const previous = current?.booking_version === booking.version ? current : undefined;
  const fields = inputs ?? previous?.checks ?? {};
  const path = '/bookings/' + booking.id + '/readiness';
  return layout('Booking readiness', `<p><a href="/bookings/${booking.id}">Back to booking</a> ·
    ${escape(booking.day)} · ${escape(booking.crew_name)}</p>
    ${error ? bookingError({ message: error }) : ''}
    ${current && !previous ? '<p><strong>Recheck needed:</strong> the booking changed after the latest check.</p>' : ''}
    <section class="panel"><h2>What to confirm</h2>
      <p>Access instructions: ${escape(site?.access_notes || 'None recorded.')}</p>
      <p>Preferred contact: ${escape(contact?.preference ?? 'None')}${contact?.preference === 'email' ? ' · ' + escape(contact.email) :
        contact?.preference === 'phone' ? ' · ' + escape(contact.phone) : ''}</p>
    </section>
    ${booking.job_state === 'scheduled' ? `<form method="post" action="${path}">
      <h2>Record readiness</h2>
      <input type="hidden" name="version" value="${booking.version}">
      ${Object.entries(readinessChecks).map(([key, label]) => `<label>${escape(label)}
        <select required name="${key}"><option value="">Choose result</option>
          ${Object.entries(readinessLabels).map(([value, name]) =>
            `<option value="${value}"${fields[key] === value ? ' selected' : ''}>${name}</option>`).join('')}
        </select></label>`).join('')}
      <label>Notes <textarea name="notes" maxlength="1200">${escape(inputs?.notes ?? previous?.notes ?? '')}</textarea></label>
      <button>Save check</button>
    </form>` : '<p>This check is available before work starts.</p>'}
    ${readinessHistory(history)}`);
}

function packetWorkAreas(job) {
  const records = job.areas.length ? job.areas : (job.preparation?.areas ?? []).map(name => ({ name }));
  if (!records.length && !job.preparation?.notes) return '';
  return `<h4>Work areas</h4>${records.length ? `<ul>${records.map(area =>
    `<li>${escape(area.name)}${area.notes ? ' · ' + escape(area.notes) : ''}</li>`).join('')}</ul>` : ''}
    ${job.preparation?.notes ? `<p class="notes">${escape(job.preparation.notes)}</p>` : ''}`;
}

function packetJob(job, mode) {
  return `<article class="print-item">
    <h3>${time(job.start_minute)}–${time(job.end_minute)} · ${escape(job.title)}</h3>
    <p>${escape(job.reference ?? 'Location not recorded')}
      ${job.zone_name ? ' · ' + escape(job.zone_name) : ''} · ${jobLabel(job.job_state)}</p>
    ${mode === 'dispatch' ? `<p>${escape(job.customer)} · <a href="/bookings/${job.id}">Open booking</a></p>` : ''}
    ${job.arrival_from == null ? '' : `<p>Preferred arrival ${time(job.arrival_from)}–${time(job.arrival_until)}</p>`}
    ${job.issue?.unavailable ? `<p><strong>${escape(job.issue.unavailable)}</strong></p>` : ''}
    ${job.issue?.readiness ? `<p><strong>${escape(job.issue.readiness)}</strong></p>` : ''}
    ${job.access ? `<p class="notes"><strong>Access:</strong> ${escape(job.access)}</p>` : ''}
    ${job.instructions ? `<p class="notes"><strong>Service:</strong> ${escape(job.instructions)}</p>` : ''}
    ${packetWorkAreas(job)}
  </article>`;
}

export function workPacketPage(packet, roster) {
  return layout('Daily work packet', `
    <div class="print-hide"><p><a href="/dispatch?day=${packet.day}">Return to dispatch</a></p>
    <form method="get" action="/work-packet">
      <label>Day <input type="date" name="day" value="${packet.day}" required></label>
      <label>Crew <select name="crew"><option value="">All crews</option>${roster.map(crew =>
        `<option value="${crew.id}"${crew.id === packet.crewId ? ' selected' : ''}>${escape(crew.name)}</option>`).join('')}</select></label>
      <label>View <select name="mode">
        <option value="crew">Crew instructions</option>
        <option value="dispatch"${packet.mode === 'dispatch' ? ' selected' : ''}>Dispatch summary</option>
      </select></label>
      <button>Prepare packet</button>
    </form><p>Use your browser’s print command. Crew packets can include site access instructions.
      Share packets only with the staff who need them.</p></div>
    <p>${packet.day} · Eastern time · ${packet.total} assignments ·
      ${packet.mode === 'crew' ? 'Crew instructions' : 'Dispatch summary'}</p>
    ${packet.crews.map(crew => `<section class="panel print-crew">
      <h2>${escape(crew.name)}</h2>
      <p>Working hours: ${crew.hours.opens === crew.hours.closes ? 'Off' : time(crew.hours.opens) + '–' + time(crew.hours.closes)}</p>
      ${crew.jobs.length ? crew.jobs.map(job => packetJob(job, packet.mode)).join('') : '<p>No jobs assigned.</p>'}
    </section>`).join('')}
  `);
}

export function recordSearchPage(filters, groups) {
  const hasResults = groups.some(group => group.records.length);
  return layout('Find records', `<p>Search by title, site, customer name, or record number.</p>
    <form method="get" action="/find">
      <label>Search <input name="q" maxlength="80" value="${escape(filters.query)}" required></label>
      <label>Category <select name="kind"><option value="all">All records</option>
        ${Object.entries(searchKinds).map(([value, label]) => `<option value="${value}"${filters.kind === value ? ' selected' : ''}>${escape(label)}</option>`).join('')}</select></label>
      <button>Search</button>
    </form>
    ${hasResults ? `<div class="grid">${groups.filter(group => group.records.length).map(group =>
      `<section class="panel"><h2>${escape(group.label)}</h2>
      ${group.more ? '<p>Showing the first 20 results. Narrow the search for a smaller list.</p>' : ''}
      <ul>${group.records.map(row => `<li><a href="${escape(row.href)}">${escape(row.title)}</a>
        · ${escape(row.detail)}${row.extra ? ' · ' + escape(row.extra) : ''}</li>`).join('')}</ul>
      </section>`).join('')}</div>` : filters.query ? '<p>No matching records.</p>' : ''}
  `);
}

function reviewColumns(crews, saved = false) {
  return `<div class="grid">${crews.map(crew => `<section class="panel"><h2>${escape(crew.name)}</h2>
    <p>${crew.opens === crew.closes ? 'Off' : time(crew.opens) + '–' + time(crew.closes)} Eastern</p>
    ${crew.timeOff.length ? `<h3>Time off</h3><ul>${crew.timeOff.map(([start, end, reason]) =>
      `<li>${time(start)}–${time(end)} · ${escape(reason)}</li>`).join('')}</ul>` : ''}
    <h3>Assignments</h3>${crew.assignments.length ? `<ol>${crew.assignments.map(job => `<li>
      ${saved ? escape(job.title) : `<a href="/bookings/${job.id}">${escape(job.title)}</a>`}
      · ${time(job.start)}–${time(job.end)} · ${jobLabel(job.state)}
      ${job.location ? ' · ' + escape(job.location) : ''}
      ${job.problems.length ? `<ul>${job.problems.map(problem => `<li>${escape(problem)}</li>`).join('')}</ul>` : ''}
    </li>`).join('')}</ol>` : '<p>No assigned jobs.</p>'}
  </section>`).join('')}</div>`;
}

export function dayReviewPage(summary, error, notes = '') {
  const { date, crews, reviews, fingerprint, matchingReview } = summary;
  return layout('Dispatch day review', `<p><a href="/dispatch?day=${date}">Day board</a> · ${date}</p>
    ${error ? bookingError({ message: error }) : ''}
    <p>${matchingReview ? 'The current day matches its latest saved review.' : reviews.length
      ? 'The schedule has changed since the latest review.' : 'No review has been saved for this day.'}</p>
    ${reviewColumns(crews)}
    <form method="post" action="/dispatch/review">
      <h2>Save this review</h2>
      <input type="hidden" name="day" value="${date}">
      <input type="hidden" name="fingerprint" value="${fingerprint}">
      <label>Notes and remaining issues <textarea name="notes" maxlength="1200">${escape(notes ?? '')}</textarea></label>
      <button>Save review</button>
    </form>
    <section class="panel"><h2>Recent reviews</h2>${reviews.length ? `<ol>${reviews.map(review =>
      `<li><a href="/dispatch/review?day=${date}&amp;id=${review.id}">${escape(formatEastern(review.created_at))}</a>
      · ${escape(review.author)}${review.notes ? `<p class="notes">${escape(review.notes)}</p>` : ''}</li>`
    ).join('')}</ol>` : '<p>No saved reviews.</p>'}</section>`);
}

export function savedDayReviewPage(review) {
  return layout('Saved dispatch review', `<p><a href="/dispatch/review?day=${review.day}">Current day review</a></p>
    <p>${review.day} · Saved by ${escape(review.author)} · ${escape(formatEastern(review.created_at))}</p>
    <section class="panel"><h2>Review notes</h2>
    <p class="notes">${escape(review.notes || 'No issues noted.')}</p></section>
    ${reviewColumns(review.crews, true)}`);
}

function activityTitle(kind, row) {
  if (kind !== 'bookings') return row.label;
  return ({ booked: 'Job booked', rescheduled: 'Job rescheduled', cancelled: 'Job cancelled',
    started: 'Job started', completed: 'Job completed' })[row.label] ?? row.label;
}

export function customerActivityPage({ customer, rows, more }, { kind, page }) {
  const path = '/customers/' + customer.id + '/activity';
  const pageHref = number => path + '?' + escape(new URLSearchParams({ kind, page: String(number) }).toString());
  return layout('Customer activity', `<p><a href="/customers/${customer.id}">${escape(customer.name)}</a></p>
    <form method="get" action="${path}">
      <label>Show <select name="kind"><option value="all">All activity</option>
        ${Object.entries(activityKinds).map(([key, label]) =>
          `<option value="${key}"${kind === key ? ' selected' : ''}>${escape(label)}</option>`).join('')}
      </select></label><button>Filter activity</button>
    </form>
    <section class="panel"><h2>History</h2>
      ${rows.length ? `<ol>${rows.map(row => `<li>
        <a href="/${row.kind}/${row.entity_id}">${escape(row.title)}</a>
        · ${escape(activityTitle(row.kind, row))} · ${escape(formatEastern(row.at))}
        ${row.actor ? ' · ' + escape(row.actor) : ''}
      </li>`).join('')}</ol>` : '<p>No activity matches this page.</p>'}
      <p>Page ${page}${page > 1 ? ` · <a href="${pageHref(page - 1)}">Newer</a>` : ''}
      ${more && page < 9999 ? ` · <a href="${pageHref(page + 1)}">Older</a>` : ''}</p>
    </section>`);
}

export function cleanerAssignmentPage(job) {
  const current = job.state !== 'completed';
  return layout(job.title, `<p><a href="/cleaner?day=${job.day}">Back to crew day</a></p>
    <section class="panel"><h2>Assignment</h2>
      <p>${job.day} · ${time(job.start)}–${time(job.end)} Eastern · ${escape(job.crew)}</p>
      <p><span class="tag">${jobLabel(job.state)}</span>
        ${job.acknowledgment ? ' · Acknowledged ' + escape(formatEastern(job.acknowledgment.acknowledged_at)) : ''}</p>
      <p><strong>Site:</strong> ${escape(job.site?.reference ?? 'No saved site reference')}</p>
      ${current && job.site?.access_notes ? `<p class="notes"><strong>Access:</strong> ${escape(job.site.access_notes)}</p>` : ''}
      ${current && job.site?.service_notes ? `<p class="notes"><strong>Service instructions:</strong> ${escape(job.site.service_notes)}</p>` : ''}
    </section>
    ${preparationPanel(job.preparation)}${bookingAreasPanel(job.areas)}
    <p><a href="/bookings/${job.id}/handoffs">Job handoffs</a> · ${job.handoffs} open</p>
    <section class="panel"><h2>Assignment activity</h2>
      ${job.events.length ? `<ol>${job.events.map(event => `<li>${escape(activityTitle('bookings', { label: event.kind }))}
        · ${escape(formatEastern(event.occurred_at))}</li>`).join('')}</ol>` : '<p>No activity recorded.</p>'}
    </section>`, { restricted: true });
}

export function openSlotsPage(filter, crews, days, error, quote) {
  return layout('Find a crew opening', `
    <p><a href="/dispatch?day=${filter.date}">Back to dispatch</a>
    ${quote ? ` · Booking for <a href="/quotes/${quote.id}">${escape(quote.title)}</a>` : ''}</p>
    ${error ? bookingError({ message: error }) : ''}
    <form method="get" action="/open-slots">
      ${quote ? `<input type="hidden" name="quote" value="${quote.id}">` : ''}
      <div class="grid">
        <label>Start looking on <input type="date" name="day" value="${filter.date}" required></label>
        <label>Search period <select name="span">${[1, 3, 7].map(days =>
          `<option value="${days}"${days === filter.span ? ' selected' : ''}>${days} ${days === 1 ? 'day' : 'days'}</option>`).join('')}</select></label>
        <label>Duration <select name="duration">${serviceDurations.map(duration =>
          `<option value="${duration}"${duration === filter.duration ? ' selected' : ''}>${duration} minutes</option>`).join('')}</select></label>
        <label>Crew <select name="crew"><option value="">Any crew</option>
          ${crews.map(crew => `<option value="${crew.id}"${crew.id === filter.crewId ? ' selected' : ''}>${escape(crew.name)}</option>`).join('')}
        </select></label>
        <label>Earliest start <input type="time" name="from" value="${escape(filter.from)}"></label>
        <label>Latest start <input type="time" name="until" value="${escape(filter.until)}"></label>
      </div>
      <button>Find openings</button>
    </form>
    <p>Times are Eastern. Openings reflect the current calendar and may change before a booking is saved.</p>
    ${days.map(day => `<section class="panel"><h2><a href="/dispatch?day=${day.day}">${day.day}</a></h2>
      <p>${day.count} possible starts for a ${filter.duration}-minute job</p>
      <div class="grid">${day.crews.map(crew => `<article><h3>${escape(crew.name)}</h3>
        ${crew.starts.length ? `<ul class="slot-list">${crew.starts.map(start =>
          (() => {
            const label = time(start) + '–' + time(start + filter.duration);
            const url = new URLSearchParams({ picked: '1', date: day.day, start: time(start),
              duration: String(filter.duration), crewId: String(crew.id) });
            return `<li>${quote ? `<a href="/quotes/${quote.id}?${escape(url.toString())}">${label}</a>` : label}</li>`;
          })()).join('')}</ul>`
          : '<p>No start times fit these filters.</p>'}
      </article>`).join('')}</div></section>`).join('')}
  `);
}

function neighboringJob(job, label) {
  if (!job) return `<p>${label}: none</p>`;
  return `<p>${label}: <a href="/bookings/${job.id}">${escape(job.title)}</a>
    · ${time(job.start_minute)}–${time(job.end_minute)}${job.zone_name ? ' · ' + escape(job.zone_name) : ''}</p>`;
}

export function coverageTransferPage({ booking, quote, candidates, issue }, error) {
  const target = '/bookings/' + booking.id;
  return layout('Find replacement crew', `<p><a href="${target}">${escape(quote.title)}</a> ·
    <a href="/dispatch?day=${booking.day}">Dispatch board</a></p>
    ${error ? bookingError({ message: error }) : ''}
    <section class="panel"><h2>Current assignment</h2>
      <p>${booking.day} · ${time(booking.start_minute)}–${time(booking.end_minute)} Eastern · ${escape(booking.crew_name)}</p>
      ${issue?.unavailable ? `<p><strong>${escape(issue.unavailable)}</strong></p>` : ''}
    </section>
    ${booking.job_state !== 'scheduled' ? '<p>Only scheduled jobs can be reassigned.</p>' : `
      <h2>Crews with time available</h2>
      <p>These crews can take the job without changing its time. Check neighboring jobs for travel before reassigning.</p>
      ${candidates.length ? `<div class="grid">${candidates.map(crew => `<section class="panel">
        <h3>${escape(crew.name)}</h3>
        ${neighboringJob(crew.previous, 'Previous job')}${neighboringJob(crew.next, 'Next job')}
        <form method="post" action="${target}/coverage">
          <input type="hidden" name="version" value="${booking.version}">
          <input type="hidden" name="crewId" value="${crew.id}">
          <button>Assign to ${escape(crew.name)}</button>
        </form></section>`).join('')}</div>` : '<p>No replacement crew can cover this time. Open the booking to choose another time.</p>'}
    `}`);
}
