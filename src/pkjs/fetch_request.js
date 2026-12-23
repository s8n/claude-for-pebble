// The parts of XMLHttpRequest that claude.js uses, on top of fetch().
//
// The Pebble app makes the requests of XMLHttpRequest itself, and only passes a
// response on once it is complete. On Android, fetch() is the WebView's own and
// delivers a response while it arrives. It doesn't exist on iOS.

function isSupported() {
  return typeof fetch === 'function' && typeof TextDecoder === 'function' &&
    typeof Response === 'function' && 'body' in Response.prototype;
}

function FetchRequest() {
  this.readyState = 0;
  this.status = 0;
  this.responseText = '';
  this.headers = {};
  this.controller = typeof AbortController === 'function' ? new AbortController() : null;
}

FetchRequest.prototype.open = function (method, url) {
  this.method = method;
  this.url = url;
};

FetchRequest.prototype.setRequestHeader = function (name, value) {
  this.headers[name] = value;
};

FetchRequest.prototype.getResponseHeader = function (name) {
  return this.response ? this.response.headers.get(name) : null;
};

FetchRequest.prototype.abort = function () {
  if (this.controller) {
    this.controller.abort();
  }
};

FetchRequest.prototype.send = function (body) {
  var self = this;
  var decoder = new TextDecoder();
  var options = { method: this.method, headers: this.headers, body: body };
  if (this.controller) {
    options.signal = this.controller.signal;
  }

  fetch(this.url, options).then(function (response) {
    self.response = response;
    self.status = response.status;
    var reader = response.body.getReader();

    function readNext() {
      return reader.read().then(function (part) {
        if (part.done) {
          return;
        }
        self.responseText += decoder.decode(part.value, { stream: true });
        self.readyState = 3;
        if (self.onreadystatechange) {
          self.onreadystatechange();
        }
        return readNext();
      });
    }
    return readNext();
  }).then(function () {
    self.readyState = 4;
    self.onload();
  }, function () {
    self.readyState = 4;
    self.onerror();
  });
};

module.exports = { FetchRequest: FetchRequest, isSupported: isSupported };
