import { supabase } from "./supabase-client.js";

const workspace = document.querySelector(".workspace");
const status = document.getElementById("status");

function showError(message, error = null) {

  if (status) {
    status.textContent = message;
  }

  if (error) {
    console.error("[Tinywand Transfer]", error);
  }
}

async function initialize() {

  try {

    const { data, error } =
      await supabase.auth.getUser();

    if (error) {
      throw error;
    }

    if (!data.user) {
      window.location.replace("./login.html");
      return;
    }

    const script = document.createElement("script");

    script.src = "./js/app.js";

    script.onload = () => {

      if (workspace) {
        workspace.hidden = false;
      }

      console.info("Tinywand Transfer initialized");
    };

    script.onerror = () => {
      showError(
        "すまん！！編集機能の読み込みに失敗した!!。ページを再読み込みしてください！。"
      );
    };

    document.body.appendChild(script);

  } catch (error) {

    showError(
      "認証確認中にエラーが発生しました。通信状態を確認してください。",
      error
    );

  }

}

initialize();
