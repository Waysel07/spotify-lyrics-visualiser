// Classic script on purpose: ES modules don't load from file://, so this is the only way to say why the page is empty.
if (location.protocol === 'file:') {
  addEventListener('DOMContentLoaded', () => {
    const p = document.createElement('p');
    p.className = 'boot-error';
    p.textContent = 'Open this through a local web server, not as a file. In this folder run "python3 -m http.server 8000 --bind 127.0.0.1", then visit http://127.0.0.1:8000/';
    document.body.append(p);
  });
}
