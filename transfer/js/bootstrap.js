import { supabase } from "./supabase-client.js";

// ログイン状態を確認
async function initialize() {

  const { data, error } =
    await supabase.auth.getUser();

  if (error || !data.user) {

    window.location.replace("./login.html");

    return;
  }

  // ログイン確認後に編集画面を表示
  const workspace =
    document.querySelector(".workspace");

  if (workspace) {
    workspace.hidden = false;
  }

  // 既存の編集処理を読み込む
  const script = document.createElement("script");

  script.src = "./js/app.js";

  script.onload = () => {
    console.info("Tinywand Transfer initialized");
  };

  script.onerror = () => {
    console.error("app.jsの読み込みに失敗しました");
  };

  document.body.appendChild(script);

}

initialize();
