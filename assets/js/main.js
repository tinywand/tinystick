const params = new URLSearchParams(location.search);
if (params.get('view') === 'mobile') {
  document.body.classList.add('force-mobile');
  const link = document.getElementById('mobileViewLink');
  if (link) { link.textContent = '☆ PC版はこちら ☆'; link.href = location.pathname; }
}
document.querySelectorAll('[data-pending-link]').forEach(link => {
  const img = link.querySelector('img');
  const fallback = link.querySelector('span');
  if (img && fallback) img.addEventListener('error', () => { img.hidden = true; fallback.style.display = 'inline'; });
  link.addEventListener('click', event => {
    event.preventDefault();
    alert('リンク先URLは未設定です。');
  });
});
// AI質問機能と現代ページへの1.5秒スクロールは後日実装。
