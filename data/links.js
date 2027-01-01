  // ▼ 検索用リンクデータ（ここに追加していく）
  // nas: true のものは、ブラウザで開けないのでコピー専用ボタンになる

const LINKS = [
  // 業務システム
  　{category: "業務",name: "YCAN",keywords: ["ycan","ワイキャン","メール","庁内メール","グループウェア"],url: "http://inw1.office.ycan/"},
  　{category: "業務",name: "AINET",keywords: ["ainet","アイネット","研修","eラーニング","学習"],url: "https://moodle.an.office.ycan/"},
  　{category: "業務",name: "カオナビ",keywords: ["kaonavi","カオナビ","人事","評価","職員"],url: "https://xxxxxxxx"},
    {category: "業務",name: "共通ファイルサーバー", keywords: ["きょ", "きょうつう"],url: "file://nextcloud.sy.office.ycan" },
    {category: "業務", name: "リンクその2", keywords: ["申請", "届出"],url: "https://example.com/link2" },
    {category: "業務", name: "リンクその3", keywords: ["共有", "資料"],url: "https://example.com/link3" },
    {category: "業務", name: "NASフォルダ（例）", keywords: ["nas","共有","資料"], url: "\\\\nas\\share\\folder", nas: true },
  
 　// DX
  　{category: "DX",name: "DX能力向上システム",keywords: ["dx","タイピング","スキル","訓練","ゲーム"],url: "../dx_training/"},

　// NAS
　  {category: "共有フォルダ",name: "消防日誌フォルダ",keywords: ["日誌","消防日誌","共有","nas","フォルダ"],url: "\\LS710DAD9\share",nas: true},

   // 月報
  　{category: "月報",name: "走行距離およびアワーメーター報告（共ファイ）",keywords: ["そうこうきょり","あわーめーたー","げっぽう","ねんりょうしょうひじょうきょう","しゃりょう"],url: "\\nextcloud.sy.office.ycan\08-報告用(施設課)\★【車両係】月報用\22-旭消防署\01-月報報告\01‐走行距離、アワメーター及び給油量"},
  　{category: "月報",name: "アルコール検知使用状況（NAS）",keywords: ["あるこーる","アルコール","arukoru","報告"],url: "\\nextcloud.sy.office.ycan\02-所属\25-旭消防署\非公開\020_警防課\000_警防担当\■月報関係\６　【１日】アルコール検知器使用状況"},
  　{category: "月報",name: "訓練月報（AINET）",keywords: ["kunnrenngeppou","訓練月報","くんれんげっぽう"],url: "https://moodle.an.office.ycan/enrol/index.php?id=14"},
  　{category: "月報",name: "指令用発電機発動機定期運転実施結果（共ファイ）",keywords: ["hatudeknnki","はつでんき","発電機","指令用発電機発動機定期運転実施結果","しれいようはつでんき","ていきうんてんじっしけっか"],url: "\\nextcloud.sy.office.ycan\02-所属\25-旭消防署\非公開\020_警防課\000_警防担当\■月報関係\２　【１日・16日】指令発電機"},
  　{category: "月報",name: "出動演習結果実施表（共ファイ）",keywords: ["出動演習結果実施表","しゅつどうえんしゅうけっかじっしひょう","syutudouennsyuukekkajissihyou"],url: "\\nextcloud.sy.office.ycan\02-所属\25-旭消防署\非公開\020_警防課\000_警防担当\■月報関係\４　【１日】出動演習実施実績"},
  　{category: "月報",name: "巡回警戒実施結果（共ファイ）",keywords: ["じゅんかいけいかい","junnkaikeikaijissikekka","巡回警戒実施結果"],url: "\\nextcloud.sy.office.ycan\02-所属\25-旭消防署\非公開\020_警防課\000_警防担当\■月報関係\５　【１日】巡回警戒実施結果"},
  　{category: "月報",name: "追加削除報告書（共ファイ）",keywords: ["ついさく","追加削除報告書","tuisaku","tuikasakujo"],url: "\\nextcloud.sy.office.ycan\02-所属\25-旭消防署\非公開\100‗共有\100-共有\01月報関係\０　 追加・削除報告（各課所及び責任職入力用）"},
  　{category: "月報",name: "特殊勤務手当報告書（共ファイ）",keywords: ["特殊勤務手当報告書","とくしゅきんむてあて","とっきん"<"tokkinn","tokusyukinnmuteate",],url: "\\nextcloud.sy.office.ycan\02-所属\25-旭消防署\非公開\100‗共有\100-共有\01月報関係\１ 　特殊勤務手当（各課所入力用）【一般】"},
  　{category: "月報",name: "訓練月報（AINET）",keywords: ["kunnrenngeppou","訓練月報","くんれんげっぽう"],url: "https://moodle.an.office.ycan/enrol/index.php?id=14"},


];
