/* Copy buttons on /connect/. They ship hidden, so without JS there is no dead button. */
(function () {
	'use strict';

	var buttons = document.querySelectorAll('[data-copy]');
	if (!buttons.length) return;

	var status = document.createElement('span');
	status.className = 'visually-hidden';
	status.setAttribute('role', 'status');
	document.body.appendChild(status);

	// One message at a time: a new one replaces the last and restarts its timer.
	var statusTimer;
	function announce(message) {
		status.textContent = message;
		clearTimeout(statusTimer);
		statusTimer = setTimeout(function () { status.textContent = ''; }, 2000);
	}

	function copyBySelection(text) {
		var ta = document.createElement('textarea');
		ta.value = text;
		ta.setAttribute('readonly', '');
		ta.style.position = 'fixed';
		ta.style.opacity = '0';
		document.body.appendChild(ta);
		var focused = document.activeElement;
		ta.select();
		var ok = false;
		try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
		document.body.removeChild(ta);
		if (focused && focused.focus) focused.focus({ preventScroll: true });
		return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
	}

	function copyText(text) {
		if (navigator.clipboard && window.isSecureContext) {
			return navigator.clipboard.writeText(text).catch(function () { return copyBySelection(text); });
		}
		return copyBySelection(text);
	}

	buttons.forEach(function (btn) {
		var timer;
		function show(label, message, copied) {
			btn.textContent = label;
			btn.classList.toggle('is-copied', copied);
			announce(message);
			clearTimeout(timer);
			timer = setTimeout(function () {
				btn.textContent = 'Copy';
				btn.classList.remove('is-copied');
			}, 2000);
		}
		btn.hidden = false;
		btn.addEventListener('click', function () {
			copyText(btn.dataset.copy).then(function () {
				show('Copied', btn.dataset.copied, true);
			}, function () {
				show('Failed', 'Could not copy. Select the text and copy it yourself.', false);
			});
		});
	});
})();
