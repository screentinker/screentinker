// Everything the dashboard sends is shown with textContent: treat the context as data.
ScreenTinker.onContext(function (ctx) {
  document.getElementById('ws').textContent = ctx.workspace_id || '(none)';
  document.getElementById('role').textContent = ctx.role || '(none)';
  document.getElementById('theme').textContent = ctx.theme;
  document.getElementById('locale').textContent = ctx.locale;
});
