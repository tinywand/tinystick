import { supabase } from "./supabase-client.js?v=20261226a";

// HTML要素
const form =
  document.getElementById("registerForm");

const button =
  document.getElementById("registerButton");

const message =
  document.getElementById("message");

// 登録処理
form.addEventListener("submit", async (event) => {

  event.preventDefault();

  button.disabled = true;
  message.textContent = "登録処理中です...";

  try {

    const username =
      document.getElementById("username")
        .value.trim().toLowerCase();

    const password =
      document.getElementById("password").value;

    const passwordConfirm =
      document.getElementById("passwordConfirm").value;

    const registrationCode =
      document.getElementById("registrationCode").value;

    // ID確認
    if (!/^[a-z0-9]{4,24}$/.test(username)) {
      throw new Error(
        "IDは英数字4～24文字で入力してください"
      );
    }

    // パスワード確認
    if (password.length < 8) {
      throw new Error(
        "パスワードは8文字以上にしてください"
      );
    }

    if (password !== passwordConfirm) {
      throw new Error(
        "確認用パスワードが一致しません"
      );
    }

    // Supabase Edge Functionを呼び出す
    const { data, error } =
      await supabase.functions.invoke(
        "transfer-register",
        {
          body: {
            username,
            password,
            registrationCode
          }
        }
      );

    if (error) {
      throw new Error(
        data?.error ||
        error.message ||
        "登録処理に失敗しました"
      );
    }

    if (!data?.success) {
      throw new Error(
        data?.error ||
        "ユーザー登録に失敗しました"
      );
    }

    message.textContent =
      "登録が完了しました。ログイン画面へ移動します。";

    form.reset();

    // 2秒後にログイン画面へ
    setTimeout(() => {
      window.location.href = "./login.html";
    }, 2000);

  } catch (error) {

    message.textContent = error.message;

  } finally {

    button.disabled = false;

  }

});
