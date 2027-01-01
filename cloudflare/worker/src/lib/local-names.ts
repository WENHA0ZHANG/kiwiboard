import type { SymbolMatch } from "./symbols";

// ── Names Yahoo's search doesn't know ────────────────────────────────────────
// It takes Latin letters only. Here is what the best-known stocks, funds,
// indexes, crypto and futures are called in Chinese (simplified, traditional),
// Korean and Japanese, and the codes other sites and brokers have for some
// ("SPX500", "XAUUSD"). Looked up without a request.
//
// A line is symbol | name | exchange | what people call it. Of two with the
// same name the first is meant more often. Checked against Yahoo's own names
// on 2027-01-01.

const INDEXES = `
^GSPC|S&P 500||SPX,SP500,SPX500,US500,标普500,标普,標普500,標普,标准普尔500,標準普爾500,에스앤피500,S&P500指数
^IXIC|Nasdaq||纳斯达克,纳指,納斯達克,納指,那斯達克,나스닥,ナスダック
^NDX|Nasdaq 100||NAS100,US100,NASDAQ100,USTEC,NDX100,纳斯达克100,纳指100,納斯達克100,納指100,那斯達克100,나스닥100,ナスダック100
^DJI|Dow Jones||US30,DOW30,DJ30,DOWJONES,道琼斯,道指,道琼斯指数,道瓊,道瓊斯,다우존스,다우,ダウ平均,ダウ,NYダウ
^RUT|Russell 2000||US2000,RUSSELL2000,罗素2000,羅素2000,러셀2000,ラッセル2000
^VIX|VIX||恐慌指数,恐慌指數,波动率指数,波動率指數,변동성지수,공포지수,恐怖指数
^SOX|PHLX Semiconductor||费城半导体,费城半导体指数,费半,費城半導體,費城半導體指數,費半,필라델피아반도체,フィラデルフィア半導体
^HSI|Hang Seng||HK50,恒生,恒生指数,恒生指數,恆生,恆生指數,恒指,항셍,항셍지수,ハンセン,ハンセン指数
HSTECH.HK|Hang Seng TECH||恒生科技,恒生科技指数,恒生科技指數,恆生科技,恆生科技指數,항셍테크
000001.SS|Shanghai Composite||上证,上证指数,上证综指,上證,上證指數,상하이종합,上海総合
000300.SS|CSI 300||沪深300,滬深300,CSI300,CSI300指数
399001.SZ|Shenzhen Component||深证成指,深證成指
^N225|Nikkei 225||JP225,NIKKEI225,日经225,日经,日經225,日經,니케이225,니케이,日経平均,日経225,日経
^KS11|KOSPI||韩国综合指数,韓國綜合指數,코스피,コスピ
^TWII|TWSE||台湾加权,台湾加权指数,台灣加權,台灣加權指數,加權指數,台股,대만가권,台湾加権
^GDAXI|DAX||GER40,DE40,DAX40,德国DAX,德國DAX,독일DAX,ドイツDAX
^FTSE|FTSE 100||UK100,FTSE100,富时100,富時100,英国富时100,英國富時100
^FCHI|CAC 40||法国CAC40,法國CAC40
^BSESN|Sensex||印度孟买,孟买指数,孟買指數,센섹스,センセックス
^NSEI|Nifty 50||니프티50,ニフティ50
^STI|Singapore STI||海峡时报指数,海峽時報指數
^TNX|US 10-Year Yield||美国十年期国债,十年期美债,10年期美债,美國十年期公債,十年期美債,10年期美債,미국채10년,미국10년물,米国債10年,米10年債
DX-Y.NYB|US Dollar Index||美元指数,美元指數,달러인덱스,달러지수,ドル指数,ドルインデックス
`;

const COINS_AND_FUTURES = `
BTC-USD|Bitcoin||比特币,比特幣,비트코인,ビットコイン
ETH-USD|Ethereum||以太坊,以太币,以太幣,이더리움,イーサリアム
SOL-USD|Solana||索拉纳,索拉納,솔라나,ソラナ
XRP-USD|XRP||瑞波币,瑞波幣,瑞波,리플,リップル
DOGE-USD|Dogecoin||狗狗币,狗狗幣,도지코인,도지,ドージコイン
BNB-USD|BNB||币安币,幣安幣,바이낸스코인,バイナンスコイン
ADA-USD|Cardano||艾达币,艾達幣,에이다,カルダノ
LTC-USD|Litecoin||莱特币,萊特幣,라이트코인,ライトコイン
AVAX-USD|Avalanche||雪崩协议,雪崩協議,아발란체,アバランチ
LINK-USD|Chainlink||체인링크,チェーンリンク
DOT-USD|Polkadot||波卡,波卡币,波卡幣,폴카닷,ポルカドット
SHIB-USD|Shiba Inu||柴犬币,柴犬幣,시바이누,柴犬コイン,シバイヌ
TRX-USD|TRON||波场,波場,波场币,波場幣,트론,トロン
BCH-USD|Bitcoin Cash||比特币现金,比特幣現金,비트코인캐시,ビットコインキャッシュ
GC=F|Gold||XAUUSD,XAU,黄金,黄金期货,黃金,黃金期貨,金,금,금선물,골드,ゴールド,金先物
SI=F|Silver||XAGUSD,XAG,白银,白银期货,白銀,白銀期貨,은,은선물,シルバー,銀,銀先物
HG=F|Copper||铜,铜期货,銅,銅期貨,구리,銅先物
CL=F|Crude Oil||WTI,USOIL,原油,原油期货,石油,原油期貨,WTI原油,美油,원유,유가,原油先物
BZ=F|Brent Crude Oil||UKOIL,布伦特原油,布油,布伦特,布蘭特原油,布倫特原油,브렌트유,ブレント原油,北海ブレント
NG=F|Natural Gas||NATGAS,天然气,天然气期货,天然氣,天然氣期貨,천연가스,天然ガス
PL=F|Platinum||铂金,白金,鉑金,백금,플래티넘,プラチナ
PA=F|Palladium||钯金,鈀金,팔라듐,パラジウム
ZC=F|Corn||玉米,옥수수,トウモロコシ,とうもろこし
ZW=F|Wheat||小麦,小麥,밀
ZS=F|Soybeans||大豆,黄豆,黃豆,대두,콩
KC=F|Coffee||咖啡,咖啡期货,咖啡期貨,커피,コーヒー
SB=F|Sugar||糖,白糖,설탕,砂糖
CT=F|Cotton||棉花,면화,綿花
CC=F|Cocoa||可可,코코아,ココア
ES=F|E-Mini S&P 500||标普期货,标普500期货,標普期貨,標普500期貨,S&P500선물,S&P500先物
NQ=F|E-Mini Nasdaq 100||纳指期货,纳斯达克期货,納指期貨,那斯達克期貨,나스닥선물,ナスダック先物
YM=F|E-Mini Dow Jones||道指期货,道琼斯期货,道指期貨,道瓊期貨,다우선물,ダウ先物
RTY=F|E-Mini Russell 2000||罗素2000期货,羅素2000期貨,러셀2000선물
`;

const STOCKS = `
AAPL|Apple Inc.|Q|苹果,蘋果,애플,アップル
NVDA|NVIDIA Corporation|Q|英伟达,輝達,英偉達,辉达,엔비디아,エヌビディア
MSFT|Microsoft Corporation|Q|微软,微軟,마이크로소프트,마소,マイクロソフト
GOOGL|Alphabet Inc.|Q|谷歌,字母表,구글,알파벳,グーグル,アルファベット
GOOG|Alphabet Inc.|Q|谷歌,字母表,구글,알파벳,グーグル,アルファベット
AMZN|Amazon.com, Inc.|Q|亚马逊,亞馬遜,아마존,アマゾン
META|Meta Platforms, Inc.|Q|脸书,臉書,脸谱,메타,페이스북,メタ,フェイスブック
TSLA|Tesla, Inc.|Q|特斯拉,테슬라,テスラ
AVGO|Broadcom Inc.|Q|博通,브로드컴,ブロードコム
TSM|Taiwan Semiconductor Manufacturing Company Limited|N|台积电,台積電,대만반도체,台湾セミコンダクター
AMD|Advanced Micro Devices, Inc.|Q|超威半导体,超威,超微半导体,超微,超微半導體,에이엠디,アドバンスト・マイクロ・デバイセズ
INTC|Intel Corporation|Q|英特尔,英特爾,인텔,インテル
QCOM|QUALCOMM Incorporated|Q|高通,퀄컴,クアルコム
MU|Micron Technology, Inc.|Q|美光,美光科技,마이크론,マイクロン
ARM|Arm Holdings plc|Q|安谋,安謀,암홀딩스,アーム
ASML|ASML Holding N.V.|Q|阿斯麦,艾司摩尔,阿斯麥,艾司摩爾,에이에스엠엘
ORCL|Oracle Corporation|N|甲骨文,오라클,オラクル
PLTR|Palantir Technologies Inc.|Q|帕兰提尔,帕蘭泰爾,팔란티어,パランティア
NFLX|Netflix, Inc.|Q|奈飞,网飞,網飛,奈飛,넷플릭스,ネットフリックス
BRK-B|Berkshire Hathaway Inc.|N|BRKB,伯克希尔,伯克希尔哈撒韦,伯克希爾,波克夏,巴郡,버크셔해서웨이,버크셔,バークシャー・ハサウェイ
BRK-A|Berkshire Hathaway Inc.|N|BRKA,伯克希尔,伯克希尔哈撒韦,伯克希爾,波克夏,巴郡,버크셔해서웨이,버크셔,バークシャー・ハサウェイ
CRM|Salesforce, Inc.|N|赛富时,賽富時,세일즈포스,セールスフォース
ADBE|Adobe Inc.|Q|奥多比,奧多比,어도비,アドビ
NOW|ServiceNow, Inc.|N|서비스나우,サービスナウ
INTU|Intuit Inc.|Q|财捷,財捷,인튜이트,インテュイット
IBM|International Business Machines Corporation|N|国际商业机器,國際商業機器,아이비엠,アイビーエム
CSCO|Cisco Systems, Inc.|Q|思科,시스코,シスコ,シスコシステムズ
ANET|Arista Networks, Inc.|N|아리스타,アリスタ
TXN|Texas Instruments Incorporated|Q|德州仪器,德州儀器,텍사스인스트루먼트,テキサス・インスツルメンツ
AMAT|Applied Materials, Inc.|Q|应用材料,應用材料,어플라이드머티어리얼즈,アプライド・マテリアルズ
LRCX|Lam Research Corporation|Q|泛林,泛林集团,科林研發,램리서치,ラムリサーチ
KLAC|KLA Corporation|Q|科磊,科天半导体
ADI|Analog Devices, Inc.|Q|亚德诺,亞德諾,아날로그디바이스,アナログ・デバイセズ
MRVL|Marvell Technology, Inc.|Q|迈威尔,美满电子,邁威爾,마벨,マーベル・テクノロジー
NXPI|NXP Semiconductors N.V.|Q|恩智浦,엔엑스피
ON|ON Semiconductor Corporation|Q|安森美,온세미,オン・セミコンダクター
SMCI|Super Micro Computer, Inc.|Q|超微电脑,美超微,슈퍼마이크로,スーパー・マイクロ
DELL|Dell Technologies Inc.|N|戴尔,戴爾,델,델테크놀로지스,デル
HPQ|HP Inc.|N|惠普
HPE|Hewlett Packard Enterprise Company|N|慧与,慧與
WDC|Western Digital Corporation|Q|西部数据,西部數據,威騰,威騰電子,웨스턴디지털,ウエスタンデジタル
STX|Seagate Technology Holdings plc|Q|希捷,시게이트,シーゲイト
SNDK|Sandisk Corporation|Q|闪迪,閃迪,晟碟,샌디스크,サンディスク
SNOW|Snowflake Inc.|N|스노우플레이크,スノーフレイク
CRWD|CrowdStrike Holdings, Inc.|Q|크라우드스트라이크,クラウドストライク
PANW|Palo Alto Networks, Inc.|Q|派拓网络,派拓網路,팔로알토,パロアルト
NET|Cloudflare, Inc.|N|클라우드플레어,クラウドフレア
DDOG|Datadog, Inc.|Q|데이터독,データドッグ
APP|AppLovin Corporation|Q|앱러빈,アップラビン
CRWV|CoreWeave, Inc.|Q|코어위브,コアウィーブ
NBIS|Nebius Group N.V.|Q|네비우스,ネビウス
VRT|Vertiv Holdings Co|N|버티브,バーティブ
IONQ|IonQ, Inc.|N|아이온큐,イオンキュー
RGTI|Rigetti Computing, Inc.|Q|리게티,リゲッティ
ZM|Zoom Communications, Inc.|Q|줌,ズーム
UBER|Uber Technologies, Inc.|N|优步,優步,우버,ウーバー
ABNB|Airbnb, Inc.|Q|爱彼迎,愛彼迎,에어비앤비,エアビーアンドビー,エアビー
BKNG|Booking Holdings Inc.|Q|부킹홀딩스,ブッキング
DASH|DoorDash, Inc.|Q|도어대시,ドアダッシュ
SHOP|Shopify Inc.|Q|쇼피파이,ショッピファイ
SPOT|Spotify Technology S.A.|N|스포티파이,スポティファイ
RDDT|Reddit, Inc.|N|레딧,レディット
SNAP|Snap Inc.|N|스냅,スナップ
PINS|Pinterest, Inc.|N|핀터레스트,ピンタレスト
EBAY|eBay Inc.|Q|易贝,億貝,이베이,イーベイ
RBLX|Roblox Corporation|N|罗布乐思,羅布樂思,機器磚塊,로블록스,ロブロックス
U|Unity Software Inc.|N|유니티,ユニティ
TTWO|Take-Two Interactive Software, Inc.|Q|테이크투,テイクツー
COIN|Coinbase Global, Inc.|Q|코인베이스,コインベース
HOOD|Robinhood Markets, Inc.|Q|罗宾汉,羅賓漢,로빈후드,ロビンフッド
MSTR|Strategy Inc|Q|微策略,마이크로스트래티지,스트래티지,マイクロストラテジー,ストラテジー
CRCL|Circle Internet Group|N|서클,써클,サークル
PYPL|PayPal Holdings, Inc.|Q|贝宝,貝寶,페이팔,ペイパル
AFRM|Affirm Holdings, Inc.|Q|어펌,アファーム
SOFI|SoFi Technologies, Inc.|Q|소파이
V|Visa Inc.|N|维萨,維薩,威士,비자,ビザ
MA|Mastercard Incorporated|N|万事达,萬事達,마스터카드,マスターカード
AXP|American Express Company|N|美国运通,美國運通,아메리칸익스프레스,アメリカン・エキスプレス,アメックス
JPM|JPMorgan Chase & Co.|N|摩根大通,小摩,제이피모건,JP모건,JPモルガン
BAC|Bank of America Corporation|N|美国银行,美國銀行,뱅크오브아메리카,バンク・オブ・アメリカ
WFC|Wells Fargo & Company|N|富国银行,富國銀行,웰스파고,ウェルズ・ファーゴ
C|Citigroup Inc.|N|花旗,花旗集团,花旗集團,씨티그룹,シティグループ
GS|The Goldman Sachs Group, Inc.|N|高盛,골드만삭스,ゴールドマン・サックス
MS|Morgan Stanley|N|摩根士丹利,大摩,모건스탠리,モルガン・スタンレー
BLK|BlackRock, Inc.|N|贝莱德,貝萊德,블랙록,ブラックロック
BX|Blackstone Inc.|N|黑石,黑石集团,黑石集團,블랙스톤,ブラックストーン
SCHW|The Charles Schwab Corporation|N|嘉信理财,嘉信,嘉信理財,찰스슈왑,チャールズ・シュワブ
SPGI|S&P Global Inc.|N|标普全球,標普全球
MCO|Moody's Corporation|N|穆迪,무디스,ムーディーズ
LLY|Eli Lilly and Company|N|礼来,禮來,일라이릴리,릴리,イーライリリー
UNH|UnitedHealth Group Incorporated|N|联合健康,聯合健康,유나이티드헬스,ユナイテッドヘルス
JNJ|Johnson & Johnson|N|强生,強生,嬌生,존슨앤드존슨,존슨앤존슨,ジョンソン・エンド・ジョンソン
NVO|Novo Nordisk A/S|N|诺和诺德,諾和諾德,노보노디스크,ノボノルディスク
PFE|Pfizer Inc.|N|辉瑞,輝瑞,화이자,ファイザー
MRK|Merck & Co., Inc.|N|默沙东,默沙東,默克,머크,メルク
ABBV|AbbVie Inc.|N|艾伯维,艾伯維,애브비,アッヴィ
ABT|Abbott Laboratories|N|雅培,亞培,애보트,アボット
AMGN|Amgen Inc.|Q|安进,安進,암젠,アムジェン
GILD|Gilead Sciences, Inc.|Q|吉利德,길리어드,ギリアド
MRNA|Moderna, Inc.|Q|莫德纳,莫德納,모더나,モデルナ
BNTX|BioNTech SE|Q|拜恩泰科,바이오엔텍,ビオンテック
BMY|Bristol-Myers Squibb Company|N|百时美施贵宝,必治妥施貴寶,브리스톨마이어스스퀴브,ブリストル・マイヤーズ
AZN|AstraZeneca PLC|N|阿斯利康,阿斯特捷利康,아스트라제네카,アストラゼネカ
NVS|Novartis AG|N|诺华,諾華,노바티스,ノバルティス
GSK|GSK plc|N|葛兰素史克,葛蘭素史克
SNY|Sanofi|Q|赛诺菲,賽諾菲,사노피,サノフィ
TMO|Thermo Fisher Scientific Inc.|N|赛默飞,賽默飛,써모피셔,サーモフィッシャー
DHR|Danaher Corporation|N|丹纳赫,丹納赫,다나허,ダナハー
ISRG|Intuitive Surgical, Inc.|Q|直觉外科,直覺外科,인튜이티브서지컬,インテュイティブ・サージカル
MDT|Medtronic plc|N|美敦力,메드트로닉,メドトロニック
TEM|Tempus AI, Inc.|Q|템퍼스,テンパス
HIMS|Hims & Hers Health, Inc.|N|힘스
BA|The Boeing Company|N|波音,보잉,ボーイング
LMT|Lockheed Martin Corporation|N|洛克希德马丁,洛克希德·马丁,洛克希德馬丁,록히드마틴,ロッキード・マーチン
RTX|RTX Corporation|N|雷神,레이시온,レイセオン
NOC|Northrop Grumman Corporation|N|诺斯罗普,諾斯洛普,노스롭그루먼,ノースロップ
GD|General Dynamics Corporation|N|通用动力,通用動力
GE|GE Aerospace|N|通用电气,通用電氣,奇異,제너럴일렉트릭,ゼネラル・エレクトリック
GEV|GE Vernova Inc.|N|GE버노바,GEベルノバ
CAT|Caterpillar Inc.|N|卡特彼勒,開拓重工,캐터필러,キャタピラー
DE|Deere & Company|N|迪尔,约翰迪尔,迪爾,約翰迪爾,디어,ディア
HON|Honeywell International Inc.|Q|霍尼韦尔,霍尼韋爾,漢威聯合,하니웰,ハネウェル
UPS|United Parcel Service, Inc.|N|联合包裹,聯合包裹,優比速
FDX|FedEx Corporation|N|联邦快递,聯邦快遞,페덱스,フェデックス
UNP|Union Pacific Corporation|N|联合太平洋,聯合太平洋,유니온퍼시픽,ユニオン・パシフィック
DAL|Delta Air Lines, Inc.|N|达美航空,達美航空,델타항공,デルタ航空
UAL|United Airlines Holdings, Inc.|Q|联合航空,美联航,聯合航空,유나이티드항공,ユナイテッド航空
AAL|American Airlines Group Inc.|Q|美国航空,美國航空,아메리칸항공,アメリカン航空
LUV|Southwest Airlines Co.|N|西南航空
CCL|Carnival Corporation Ltd.|N|嘉年华,嘉年華,카니발,カーニバル
MAR|Marriott International, Inc.|Q|万豪,萬豪,메리어트,マリオット
HLT|Hilton Worldwide Holdings Inc.|Q|希尔顿,希爾頓,힐튼,ヒルトン
RKLB|Rocket Lab Corporation|Q|火箭实验室,火箭實驗室,로켓랩,ロケットラボ
JOBY|Joby Aviation, Inc.|N|조비,조비에비에이션,ジョビー
ACHR|Archer Aviation Inc.|N|아처에비에이션,アーチャー
OKLO|Oklo Inc.|N|오클로,オクロ
SMR|NuScale Power Corporation|N|뉴스케일,ニュースケール
CEG|Constellation Energy Corporation|Q|컨스텔레이션,コンステレーション
VST|Vistra Corp.|N|비스트라,ビストラ
NEE|NextEra Energy, Inc.|N|넥스트에라,ネクステラ
FSLR|First Solar, Inc.|Q|第一太阳能,第一太陽能,퍼스트솔라,ファーストソーラー
ENPH|Enphase Energy, Inc.|Q|엔페이즈,エンフェーズ
PLUG|Plug Power Inc.|Q|플러그파워,プラグパワー
BE|Bloom Energy Corporation|N|블룸에너지,ブルームエナジー
XOM|ExxonMobil Holdings Corporation|N|埃克森美孚,埃克森,艾克森美孚,엑손모빌,엑슨모빌,エクソンモービル
CVX|Chevron Corporation|N|雪佛龙,雪佛龍,셰브론,쉐브론,シェブロン
COP|ConocoPhillips|N|康菲石油,康菲,코노코필립스,コノコフィリップス
OXY|Occidental Petroleum Corporation|N|西方石油,옥시덴털,オキシデンタル
SLB|SLB N.V.|N|斯伦贝谢,斯倫貝謝,슐럼버거,シュルンベルジェ
SHEL|Shell plc|N|壳牌,殼牌,쉘,シェル
BP|BP p.l.c.|N|英国石油,英國石油
FCX|Freeport-McMoRan Inc.|N|自由港,自由港麦克莫兰,自由港麥克莫蘭,프리포트맥모란,フリーポート
NEM|Newmont Corporation|N|纽蒙特,紐蒙特,뉴몬트,ニューモント
B|Barrick Mining Corporation|N|巴里克,巴里克黄金,巴里克黃金,배릭,バリック
RIO|Rio Tinto Group|N|力拓,리오틴토,リオ・ティント
BHP|BHP Group Limited|N|必和必拓
VALE|Vale S.A.|N|淡水河谷
WMT|Walmart Inc.|Q|沃尔玛,沃爾瑪,월마트,ウォルマート
COST|Costco Wholesale Corporation|Q|好市多,开市客,코스트코,コストコ
TGT|Target Corporation|N|塔吉特,타깃,타겟,ターゲット
HD|The Home Depot, Inc.|N|家得宝,家得寶,홈디포,ホーム・デポ
LOW|Lowe's Companies, Inc.|N|劳氏,勞氏,로우스,ロウズ
NKE|NIKE, Inc.|N|耐克,耐吉,나이키,ナイキ
LULU|lululemon athletica inc.|Q|露露乐蒙,露露樂蒙,룰루레몬,ルルレモン
SBUX|Starbucks Corporation|Q|星巴克,스타벅스,スターバックス,スタバ
MCD|McDonald's Corporation|N|麦当劳,麥當勞,맥도날드,マクドナルド
CMG|Chipotle Mexican Grill, Inc.|N|치폴레,チポトレ
YUM|Yum! Brands, Inc.|N|百胜餐饮,百勝餐飲,얌브랜즈,ヤム・ブランズ
KO|The Coca-Cola Company|N|可口可乐,可口可樂,코카콜라,コカ・コーラ
PEP|PepsiCo, Inc.|Q|百事可乐,百事,百事可樂,펩시코,펩시,ペプシコ,ペプシ
MNST|Monster Beverage Corporation|Q|怪物饮料,怪物飲料,몬스터베버리지,モンスター
PG|The Procter & Gamble Company|N|宝洁,寶潔,寶僑,프록터앤드갬블,피앤지,プロクター・アンド・ギャンブル
UL|Unilever PLC|N|联合利华,聯合利華,유니레버,ユニリーバ
EL|The Estée Lauder Companies Inc.|N|雅诗兰黛,雅詩蘭黛,에스티로더,エスティローダー
PM|Philip Morris International Inc.|N|菲利普莫里斯,필립모리스,フィリップ・モリス
MO|Altria Group, Inc.|N|奥驰亚,奧馳亞,高特利,알트리아,アルトリア
DIS|The Walt Disney Company|N|迪士尼,디즈니,ディズニー
CMCSA|Comcast Corporation|Q|康卡斯特,컴캐스트,コムキャスト
T|AT&T Inc.|N|美国电话电报,美國電話電報,에이티앤티
VZ|Verizon Communications Inc.|N|威瑞森,威訊,버라이즌,ベライゾン
TMUS|T-Mobile US, Inc.|Q|티모바일,Tモバイル
F|Ford Motor Company|N|福特,福特汽车,福特汽車,포드,フォード
GM|General Motors Company|Q|通用汽车,通用汽車,제너럴모터스,ゼネラル・モーターズ
RIVN|Rivian Automotive, Inc.|Q|리비안,リビアン
LCID|Lucid Group, Inc.|Q|루시드,ルーシッド
RACE|Ferrari N.V.|N|法拉利,페라리,フェラーリ
GME|GameStop Corp.|N|游戏驿站,遊戲驛站,게임스톱,게임스탑,ゲームストップ
AMC|AMC Entertainment Holdings, Inc.|N|AMC院线,AMC院線
TM|Toyota Motor Corporation|N|丰田,丰田汽车,豐田,豐田汽車,토요타,도요타,トヨタ,トヨタ自動車
HMC|Honda Motor Co., Ltd.|N|本田,本田汽车,本田汽車,혼다,ホンダ
SONY|Sony Group Corporation|N|索尼,소니,ソニー
MUFG|Mitsubishi UFJ Financial Group, Inc.|N|三菱UFJ,三菱日联,미쓰비시UFJ
SMFG|Sumitomo Mitsui Financial Group, Inc.|N|三井住友
MFG|Mizuho Financial Group, Inc.|N|みずほ,瑞穗金融
BABA|Alibaba Group Holding Limited|N|阿里巴巴,阿里,알리바바,アリババ
PDD|PDD Holdings Inc.|Q|拼多多,핀둬둬
JD|JD.com, Inc.|Q|京东,京東,징둥닷컴,징둥,JDドットコム
BIDU|Baidu, Inc.|Q|百度,바이두,バイドゥ
NTES|NetEase, Inc.|Q|网易,網易,넷이즈,ネットイース
NIO|NIO Inc.|N|蔚来,蔚来汽车,蔚來,蔚來汽車,니오
XPEV|XPeng Inc.|N|小鹏,小鹏汽车,小鵬,小鵬汽車,샤오펑
LI|Li Auto Inc.|Q|理想汽车,理想,理想汽車,리오토
BILI|Bilibili Inc.|Q|哔哩哔哩,嗶哩嗶哩,B站,빌리빌리,ビリビリ
TME|Tencent Music Entertainment Group|N|腾讯音乐,騰訊音樂,텐센트뮤직
TCOM|Trip.com Group Limited|Q|携程,攜程,트립닷컴,トリップドットコム
BEKE|KE Holdings Inc.|N|贝壳,貝殼
FUTU|Futu Holdings Limited|Q|富途,푸투
TIGR|UP Fintech Holding Limited|Q|老虎证券,老虎證券
EDU|New Oriental Education & Technology Group Inc.|N|新东方,新東方
TAL|TAL Education Group|N|好未来,好未來
YUMC|Yum China Holdings, Inc.|N|百胜中国,百勝中國
ZTO|ZTO Express (Cayman) Inc.|N|中通快递,中通快遞
VIPS|Vipshop Holdings Limited|N|唯品会,唯品會
WB|Weibo Corporation|Q|微博,웨이보
IQ|iQIYI, Inc.|Q|爱奇艺,愛奇藝,아이치이
HTHT|H World Group Limited|Q|华住,華住
SE|Sea Limited|N|冬海集团,冬海,冬海集團
GRAB|Grab Holdings Limited|Q|그랩,グラブ
MELI|MercadoLibre, Inc.|Q|美客多,메르카도리브레,メルカドリブレ
CPNG|Coupang, Inc.|N|酷澎,쿠팡,クーパン
HSBC|HSBC Holdings plc|N|汇丰,汇丰控股,滙豐,滙豐控股,匯豐
UBS|UBS Group AG|N|瑞银,瑞銀
BCS|Barclays PLC|N|巴克莱,巴克萊
DB|Deutsche Bank Aktiengesellschaft|N|德意志银行,德意志銀行
SAP|SAP SE|N|思爱普,思愛普
NOK|Nokia Oyj|N|诺基亚,諾基亞,노키아,ノキア
ERIC|Telefonaktiebolaget LM Ericsson (publ)|Q|爱立信,愛立信,에릭슨,エリクソン
STM|STMicroelectronics N.V.|N|意法半导体,意法半導體
UMC|United Microelectronics Corporation|N|联电,联华电子,聯電,聯華電子
ASX|ASE Technology Holding Co., Ltd.|N|日月光
CHT|Chunghwa Telecom Co., Ltd.|N|中华电信,中華電信
SKM|SK Telecom Co., Ltd.|N|SK텔레콤
PKX|POSCO Holdings Inc.|N|포스코,浦项制铁
0700.HK|Tencent Holdings Limited||腾讯,腾讯控股,騰訊,騰訊控股,텐센트,テンセント
9988.HK|Alibaba Group Holding Limited||阿里巴巴,알리바바,アリババ
3690.HK|Meituan||美团,美團,메이퇀
1810.HK|Xiaomi Corporation||小米,小米集团,小米集團,샤오미,シャオミ
1211.HK|BYD Company Limited||比亚迪,比亞迪,비야디
1024.HK|Kuaishou Technology||快手
9618.HK|JD.com, Inc.||京东,京東,징둥닷컴
0981.HK|Semiconductor Manufacturing International Corporation||中芯国际,中芯國際
0388.HK|Hong Kong Exchanges and Clearing Limited||港交所,香港交易所
1299.HK|AIA Group Limited||友邦保险,友邦,友邦保險
0941.HK|China Mobile Limited||中国移动,中國移動
2318.HK|Ping An Insurance (Group) Company of China, Ltd.||中国平安,中國平安
9992.HK|Pop Mart International Group Limited||泡泡玛特,泡泡瑪特,팝마트,ポップマート
600519.SS|Kweichow Moutai Co., Ltd.||贵州茅台,茅台,貴州茅台
300750.SZ|Contemporary Amperex Technology Co., Limited||宁德时代,寧德時代
TCEHY|Tencent Holdings Limited|O|腾讯,騰訊,텐센트,テンセント
BYDDY|BYD Company Limited|O|比亚迪,比亞迪,비야디
LKNCY|Luckin Coffee Inc.|O|瑞幸咖啡,瑞幸
2330.TW|Taiwan Semiconductor Manufacturing Company Limited||台积电,台積電
2317.TW|Hon Hai Precision Industry Co., Ltd.||鸿海,富士康,鴻海
2454.TW|MediaTek Inc.||联发科,聯發科
005930.KS|Samsung Electronics Co., Ltd.||三星电子,三星,三星電子,삼성전자,삼성,サムスン電子,サムスン
000660.KS|SK hynix Inc.||SK海力士,海力士,SK하이닉스,하이닉스,SKハイニックス
373220.KS|LG Energy Solution, Ltd.||LG에너지솔루션
005380.KS|Hyundai Motor Company||现代汽车,現代汽車,현대차,현대자동차,現代自動車
000270.KS|Kia Corporation||起亚,起亞,기아
035420.KS|NAVER Corporation||네이버,ネイバー
035720.KS|Kakao Corp.||카카오,カカオ
207940.KS|Samsung Biologics Co.,Ltd.||삼성바이오로직스
068270.KS|Celltrion, Inc.||셀트리온
005490.KS|POSCO Holdings Inc.||포스코홀딩스
012450.KS|Hanwha Aerospace Co., Ltd.||한화에어로스페이스
034020.KS|Doosan Enerbility Co., Ltd.||두산에너빌리티
105560.KS|KB Financial Group Inc.||KB금융
7203.T|Toyota Motor Corporation||丰田,豐田,トヨタ自動車,トヨタ
6758.T|Sony Group Corporation||索尼,ソニーグループ,ソニー
7974.T|Nintendo Co., Ltd.||任天堂,닌텐도,ニンテンドー
9984.T|SoftBank Group Corp.||软银,软银集团,軟銀,軟銀集團,소프트뱅크,ソフトバンクグループ,ソフトバンク
6861.T|Keyence Corporation||基恩士,キーエンス
8035.T|Tokyo Electron Limited||东京电子,東京威力科創,東京エレクトロン
9983.T|Fast Retailing Co., Ltd.||优衣库,優衣庫,迅销,迅銷,유니클로,ファーストリテイリング,ユニクロ
6857.T|Advantest Corporation||爱德万测试,愛德萬測試,アドバンテスト
285A.T|Kioxia Holdings Corporation||铠侠,鎧俠,キオクシア
8306.T|Mitsubishi UFJ Financial Group, Inc.||三菱UFJ
6501.T|Hitachi, Ltd.||日立,日立製作所
7011.T|Mitsubishi Heavy Industries, Ltd.||三菱重工,三菱重工業
8058.T|Mitsubishi Corporation||三菱商事
6920.T|Lasertec Corporation||レーザーテック
4063.T|Shin-Etsu Chemical Co., Ltd.||信越化学,信越化學
6098.T|Recruit Holdings Co., Ltd.||リクルート
7267.T|Honda Motor Co., Ltd.||本田,ホンダ,本田技研工業
9432.T|NTT, Inc.||日本電信電話
NTDOY|Nintendo Co., Ltd.|O|任天堂,닌텐도,ニンテンドー
SFTBY|SoftBank Group Corp.|O|软银,軟銀,소프트뱅크,ソフトバンク
D05.SI|DBS Group Holdings Ltd||星展,星展银行,星展銀行
O39.SI|Oversea-Chinese Banking Corporation Limited||华侨银行,華僑銀行
U11.SI|United Overseas Bank Limited||大华银行,大華銀行
NESN.SW|Nestlé S.A.||雀巢,네슬레,ネスレ
MC.PA|LVMH Moët Hennessy - Louis Vuitton, Société Européenne||路易威登,루이비통,ルイ・ヴィトン
RMS.PA|Hermès International Société en commandite par actions||爱马仕,愛馬仕,에르메스,エルメス
OR.PA|L'Oréal S.A.||欧莱雅,歐萊雅,萊雅,로레알,ロレアル
AIR.PA|Airbus SE||空中客车,空客,空中巴士,에어버스,エアバス
SIE.DE|Siemens Aktiengesellschaft||西门子,西門子,지멘스,シーメンス
BMW.DE|Bayerische Motoren Werke Aktiengesellschaft||宝马,寶馬
MBG.DE|Mercedes-Benz Group AG||奔驰,梅赛德斯奔驰,賓士,벤츠,メルセデス・ベンツ
VOW3.DE|Volkswagen AG||大众汽车,大眾汽車,福斯汽車,폭스바겐,フォルクスワーゲン
P911.DE|Dr. Ing. h.c. F. Porsche AG||保时捷,保時捷,포르쉐,ポルシェ
ADS.DE|adidas AG||阿迪达斯,愛迪達,아디다스,アディダス
RHHBY|Roche Holding AG|O|罗氏,羅氏,로슈,ロシュ
`;

const FUNDS = `
SPY|State Street SPDR S&P 500 ETF Trust|P|标普500ETF,標普500ETF,S&P500ETF
VOO|Vanguard S&P 500 ETF|P|标普500ETF,標普500ETF,S&P500ETF
QQQ|Invesco QQQ Trust|Q|纳指ETF,纳斯达克100ETF,納指ETF,那斯達克100ETF,나스닥100ETF,ナスダック100ETF
TQQQ|ProShares UltraPro QQQ|Q|三倍做多纳指,三倍做多那斯達克,나스닥3배
SQQQ|ProShares UltraPro Short QQQ|Q|三倍做空纳指,三倍做空那斯達克
SOXL|Direxion Daily Semiconductor Bull 3X Shares|P|三倍做多半导体,三倍做多半導體,반도체3배
SMH|VanEck Semiconductor ETF|Q|半导体ETF,半導體ETF,반도체ETF,半導体ETF
SOXX|iShares Semiconductor ETF|Q|半导体ETF,半導體ETF,반도체ETF,半導体ETF
GLD|SPDR Gold Shares|P|黄金ETF,黃金ETF,금ETF,金ETF
SLV|iShares Silver Trust|P|白银ETF,白銀ETF,은ETF,銀ETF
TLT|iShares 20+ Year Treasury Bond ETF|Q|美债ETF,美債ETF,미국채ETF,米国債ETF
IBIT|iShares Bitcoin Trust ETF|Q|比特币ETF,比特幣ETF,비트코인ETF,ビットコインETF
KWEB|KraneShares CSI China Internet ETF|P|中概互联网ETF,中概互联,中概互聯
ARKK|ARK Innovation ETF|B|方舟,方舟ETF,木头姐,木頭姐,ARK創新
SCHD|Schwab U.S. Dividend Equity ETF|P|슈드
`;

const EXCHANGES: Record<string, string> = {
  Q: "NASDAQ", N: "NYSE", P: "NYSEArca", B: "BATS Trading", O: "OTC Markets",
  HK: "Hong Kong", SS: "Shanghai", SZ: "Shenzhen", TW: "Taiwan", KS: "Korea", T: "Tokyo Stock Exchange",
  SI: "Singapore", SW: "Swiss", PA: "Paris", DE: "XETRA",
};

interface Named { match: SymbolMatch; names: string[] }
let table: Named[] | null = null;

// As the names are compared: no case, spaces or marks, full-width letters as
// plain ones, and hiragana (what a Japanese keyboard shows first) as katakana.
const fold = (text: string) => text.normalize("NFKC").toLowerCase()
  .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
  .replace(/[\s.,·・&'’\-–—/]+/g, "");

function readTable(): Named[] {
  const read = (lines: string, type: (symbol: string) => SymbolMatch["type"]): Named[] =>
    lines.trim().split("\n").map((line) => {
      const [symbol, name, ex, called] = line.split("|");
      const t = type(symbol);
      const exchange = t === "INDEX" ? "Index" : t === "CRYPTOCURRENCY" ? "Crypto" : t === "FUTURE" ? "Futures"
        : EXCHANGES[ex || symbol.slice(symbol.lastIndexOf(".") + 1)];
      const names = called.split(",").map(fold);
      if (t === "CRYPTOCURRENCY") { const coin = fold(symbol.slice(0, -4)); names.push(`${coin}usd`, `${coin}usdt`); }
      return { match: { symbol, name, exchange, type: t }, names };
    });
  return [
    ...read(INDEXES, () => "INDEX"),
    ...read(COINS_AND_FUTURES, (s) => (s.endsWith("=F") ? "FUTURE" : "CRYPTOCURRENCY")),
    ...read(STOCKS, () => "EQUITY"),
    ...read(FUNDS, () => "ETF"),
  ];
}

/** Text Yahoo can't search: it has more than Latin letters, digits and marks. */
export const notLatin = (text: string) => /[^\u0000-\u024f\u1e00-\u206f]/.test(text.normalize("NFKC"));

/**
 * The table's answers to a typed text, the best first. `exact`: the text is
 * one of its names. A code counts only when typed in full.
 */
export function findNamed(text: string): Array<{ match: SymbolMatch; exact: boolean }> {
  const t = fold(text);
  if (!t) return [];
  const whole = !notLatin(t);
  const place = (name: string): number =>
    name === t ? 0 : whole ? 9
      : name.startsWith(t) ? 1 : name.includes(t) ? 2
        : name.length > 1 && t.startsWith(name) ? 3 : 9;   // "苹果公司", "테슬라 주식"
  return (table ??= readTable())
    .map(({ match, names }) => ({ match, at: Math.min(...names.map(place)) }))
    .filter((x) => x.at < 9)
    .sort((a, b) => a.at - b.at)
    .map(({ match, at }) => ({ match, exact: at === 0 }));
}
