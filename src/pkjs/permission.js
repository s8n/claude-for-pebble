// The Pebble app lets users decide which domains an app may reach. What we need by
// default is declared in package.json, under usesPermissions. A custom API URL is
// not, so the Pebble app asks about that one when it is first used.

function hostOf(url) {
  var match = /^https?:\/\/(?:[^\/?#]*@)?(\[[^\]]*\]|[^\/?#:]+)/i.exec(url);
  return match ? match[1].toLowerCase() : '';
}

// Addresses on the user's own network share one permission
function permissionFor(host) {
  var isLocal = /^(localhost|\[.*\]|10\.[\d.]+|127\.[\d.]+|192\.168\.[\d.]+|172\.(1[6-9]|2\d|3[01])\.[\d.]+)$/.test(host) ||
    /\.(local|localhost|internal|home\.arpa)$/.test(host);
  return isLocal ? 'LocalNetwork' : 'Internet/' + host;
}

// Calls back with a description of the problem if the Pebble app blocks requests
// to this URL, or '' if it doesn't or can't tell
function findProblem(url, callback) {
  var host = hostOf(url);
  if (!host || !Pebble.permissions || !Pebble.permissions.query) {
    callback('');
    return;
  }
  Pebble.permissions.query(permissionFor(host)).then(function (state) {
    callback(state === 'prompt' || state === 'denied'
      ? 'Not allowed to reach ' + host + '. Allow it in the Pebble app on your phone.'
      : '');
  }, function () {
    callback('');
  });
}

module.exports = { findProblem: findProblem };
