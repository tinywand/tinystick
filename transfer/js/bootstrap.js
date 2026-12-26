import { supabase } from "./supabase-client.js";

const workspace =
  document.querySelector(".workspace");

const systemStatus =
  document.getElementById("systemStatus");

function showStatus(message, isError = false) {

  if (!systemStatus) {
    console.error(
      "systemStatusが見つかりません"
    );
    return;
  }

  systemStatus.textContent = message;
  systemStatus.style.color =
    isError ? "#b91c1c" : "#475569";
}

async function initialize() {

  try {

    showStatus("ログイン状態を確認しています...");

    const { data, error } =
      await supabase.auth.getUser();

    if (error) {
      throw error;
    }

    if (!data.user) {
      window.location.replace("./login.html");
      return;
    }

    showStatus("編集画面を読み込んでいます...");

    const script =
      document.createElement("script");

    script.src = "./js/app.js";

    script.onload = () => {

      if (workspace) {
        workspace.hidden = false;
      }

      showStatus("");

      console.info(
        "Tinywand Transfer initialized"
      );
    };

    script.onerror = () => {

      showStatus(
        "編集画面の読み込みに失敗しました。ページを再読み込みしてください。",
        true
      );

      console.error(
        "app.jsの読み込みに失敗しました"
      );
    };

    document.body.appendChild(script);

  } catch (error) {

    showStatus(
      "認証確認中にエラーが発生しました。通信状態を確認してください。",
      true
    );

    console.error(
      "認証エラー:",
      error
    );

  }

}

initialize();
