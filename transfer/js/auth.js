//import { createClient } from
  //"https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

import { supabase } from "./supabase-client.js?v=20261226a";

// ======================================
// Supabase接続設定
// ======================================

//const SUPABASE_URL =
  //"https://mhvuhhovskpbzerkioke.supabase.co/rest/v1/";

//const SUPABASE_KEY =
  //"sb_publishable_BsoP78nhe_ktp-9sPFRbUw_ZpK5Auk9y";

// ======================================
// Supabase初期化
// ======================================



// ======================================
// HTML要素
// ======================================

const loginForm =
  document.getElementById("loginForm");

const loginButton =
  document.getElementById("loginButton");

const message =
  document.getElementById("message");

// ======================================
// ログイン処理
// ======================================

loginForm.addEventListener(
  "submit",
  async (event) => {

    event.preventDefault();

    loginButton.disabled = true;
    message.textContent = "認証中です...";

    try {

      const username =
        document.getElementById("username")
          .value.trim().toLowerCase();

      const password =
        document.getElementById("password")
          .value;

      // ID形式チェック
      if (!/^[a-z0-9]{4,24}$/.test(username)) {
        throw new Error(
          "IDは英数字4～24文字で入力してください"
        );
      }

      // パスワードチェック
      if (password.length < 8) {
        throw new Error(
          "パスワードは8文字以上です"
        );
      }

      // 登録時と同じ内部識別子
      const internalEmail =
        `${username}@users.tinywand.invalid`;

      // Supabase Authで認証
      const { data, error } =
        await supabase.auth.signInWithPassword({
          email: internalEmail,
          password: password
        });

      if (error) {
        throw new Error(
          "IDまたはパスワードが正しくありません"
        );
      }

      if (!data.user) {
        throw new Error(
          "ユーザー情報を取得できませんでした"
        );
      }

      // 認証済みユーザーを再確認
      const { data: verified, error: verifyError } =
        await supabase.auth.getUser();

      if (verifyError || !verified.user) {
        throw new Error(
          "ログイン状態を確認できませんでした"
        );
      }

      message.textContent =
        "ログインに成功しました。";
      window.location.replace("./index.html");
      
      console.info(
        "ログイン成功:",
        verified.user.id
      );

      // 今回はログインテストのため
      // ページ遷移はまだ行わない

    } catch (error) {

      message.textContent = error.message;

    } finally {

      loginButton.disabled = false;

    }

  }
);
