import { supabase } from "./supabase-client.js";

export async function requireLogin() {

  const { data, error } =
    await supabase.auth.getUser();

  if (error || !data.user) {

    window.location.replace("./login.html");

    return null;
  }

  return data.user;
}
