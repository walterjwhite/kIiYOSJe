/**
 * Browser-side copy of `formatTimestamp` / `formatWhen` (format.ts), for pages
 * whose script runs inside the webview, such as the Model Trace page. It is
 * plain ES5-style JavaScript, injected as text. A test runs both versions on the
 * same inputs, so the two cannot drift apart.
 *
 * `String.raw` keeps the backslashes in the regular expression and the dash.
 */
export const TIMESTAMP_SCRIPT = String.raw`
function mindTimestamp(value, timeZone) {
  if (value === null || value === undefined || value === '') return '\u2014';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value.replace(/-/g, '/');
  var date = new Date(value);
  if (isNaN(date.getTime())) return String(value);
  var options = {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: true, timeZoneName: 'short'
  };
  if (timeZone) options.timeZone = timeZone;
  var parts = new Intl.DateTimeFormat('en-US', options).formatToParts(date);
  var part = function (type) {
    for (var i = 0; i < parts.length; i++) if (parts[i].type === type) return parts[i].value;
    return '';
  };
  return part('year') + '/' + part('month') + '/' + part('day') + ' ' +
    part('hour') + ':' + part('minute') + ':' + part('second') + ' ' +
    part('dayPeriod') + ' ' + part('timeZoneName');
}
`;
