/*
 * Demo dialogue, [zh, ja, en]: twenty everyday scenes of 11 to 13 lines.
 * `generateCues` walks them in order from a scene picked by the title (and
 * episode), so every film opens on a different conversation and no line
 * comes back more than three times in one film. Fictional and safe for work,
 * like every fixture. Content is fixed: tests and screenshots search it.
 */

export type DemoLine = readonly [zh: string, ja: string, en: string];

/**
 * A line some films say and others say another way. A title takes one of
 * `variants` by a hash of `choice` and its id (every episode of a title the
 * same one), so a phrase like 好久不见 turns up in a few films, not in all.
 */
export interface LineChoice {
  readonly choice: string;
  readonly variants: readonly DemoLine[];
}

export type SceneLine = DemoLine | LineChoice;

/** A line nobody could make out. Cues built from it carry the `unclear` flag. */
export const UNCLEAR_LINE: DemoLine = ['（听不清）', '（聞き取れません）', '(unclear)'];

export function isChoice(line: SceneLine): line is LineChoice {
  return !Array.isArray(line);
}

export const DEMO_SCENES: readonly (readonly SceneLine[])[] = [
  // A visitor on a rainy night.
  [
    ['请进，外面雨很大。', 'どうぞ、外はひどい雨ですね。', 'Come in, it is pouring out there.'],
    {
      choice: 'reunion',
      variants: [
        ['好久不见。', 'お久しぶりです。', 'It has been a long time.'],
        ['是你啊。', 'あなたでしたか。', 'Oh, it is you.'],
        ['还以为我认错人了。', '人違いかと思いました。', 'I thought I had the wrong person.'],
      ],
    },
    ['你一点都没变。', '全然変わってないね。', 'You have not changed at all.'],
    ['你倒是瘦了些。', 'あなたは少し痩せましたね。', 'You have lost a little weight.'],
    ['要喝点什么吗？', '何か飲みますか。', 'Would you like something to drink?'],
    ['热茶就好。', '温かいお茶で。', 'Hot tea would be nice.'],
    ['伞放在门口吧。', '傘は玄関に置いてください。', 'Leave your umbrella by the door.'],
    ['鞋子都湿透了。', '靴がびしょ濡れです。', 'My shoes are soaked through.'],
    ['我去拿条毛巾。', 'タオルを持ってきます。', 'I will get you a towel.'],
    [
      '不用麻烦了，我坐一会儿就走。',
      'いえ、すぐ帰りますから。',
      'Please do not trouble yourself. I will not stay long.',
    ],
    UNCLEAR_LINE,
    ['雨好像小了。', '雨、少し弱くなりましたね。', 'The rain seems to be easing.'],
  ],
  // Too late to go home.
  [
    ['已经这个时间了？', 'もうこんな時間？', 'Is it that late already?'],
    {
      choice: 'last-train',
      variants: [
        ['这么晚了，电车已经没有了。', 'こんな時間、もう電車はないですよ。', 'It is late. The trains have stopped.'],
        [
          '这么晚了，末班车已经开走了。',
          'この時間だと、終バスはもう出ましたよ。',
          'It is late. The last bus has gone.',
        ],
        [
          '这个时间，回去的车已经没有了。',
          'この時間じゃ、帰りの足はもうないですよ。',
          'At this hour there is no way home.',
        ],
        ['外面这么黑，路也不好走。', '外は真っ暗だし、道も悪いですよ。', 'It is pitch dark out, and the road is bad.'],
        ['桥那边的路封了。', '橋の向こうは通行止めですよ。', 'The road past the bridge is closed.'],
      ],
    },
    ['我叫辆车吧。', 'タクシーを呼びます。', 'I will call a taxi.'],
    ['这附近不太好叫车。', 'このあたりは車がつかまりにくいんです。', 'Cars are hard to find around here.'],
    ['那我走回去。', 'じゃあ、歩いて帰ります。', 'Then I will walk back.'],
    ['走回去要一个多小时呢。', '歩いたら一時間以上かかりますよ。', 'That is more than an hour on foot.'],
    ['沙发可以睡人的。', 'ソファで寝られますよ。', 'The sofa is fine to sleep on.'],
    ['这样太打扰你了。', 'それはご迷惑でしょう。', 'That would be too much trouble.'],
    ['一点也不打扰。', '全然迷惑じゃないです。', 'It is no trouble at all.'],
    ['那就……麻烦你了。', 'じゃあ……お言葉に甘えて。', 'Then... thank you.'],
    ['我去拿被子。', '布団を出してきますね。', 'I will get you a blanket.'],
    ['明天几点要出门？', '明日は何時に出ますか。', 'What time do you have to leave tomorrow?'],
  ],
  // The letter.
  [
    ['那封信，你收到了吗？', 'あの手紙、届きましたか。', 'Did you get that letter?'],
    [
      '收到了，可是一直没敢拆。',
      '届きました。でも、なかなか開けられなくて。',
      'I did, but I could not bring myself to open it.',
    ],
    ['为什么？', 'どうして？', 'Why not?'],
    [
      '怕看了以后就回不去了。',
      '読んだら、もう元には戻れない気がして。',
      'I was afraid that once I read it, there would be no going back.',
    ],
    ['里面没写什么特别的。', '特別なことは何も書いてないですよ。', 'There is nothing special in it.'],
    ['那你为什么要寄？', 'じゃあ、どうして送ったんですか。', 'Then why did you send it?'],
    ['有些话，当面说不出口。', '面と向かっては言えないこともあるから。', 'Some things are hard to say face to face.'],
    ['现在不是当面吗？', '今、面と向かってるじゃないですか。', 'Are we not face to face now?'],
    ['是啊。真奇怪。', 'そうですね。おかしいな。', 'We are. How strange.'],
    ['我回去就拆开看。', '帰ったら開けて読みます。', 'I will open it when I get home.'],
    ['不用急。', '急がなくていいですよ。', 'There is no hurry.'],
    ['信纸是你喜欢的颜色。', '便箋、あなたの好きな色にしました。', 'The paper is the colour you like.'],
  ],
  // Overtime.
  [
    ['还没下班吗？', 'まだ帰らないんですか。', 'Not gone home yet?'],
    ['报告明天早上要交。', '報告書、明日の朝までなんです。', 'The report is due tomorrow morning.'],
    ['我帮你看看吧。', 'ちょっと見てみましょうか。', 'Let me take a look.'],
    ['第三页的数字对不上。', '三ページ目の数字が合わないんです。', 'The figures on page three do not add up.'],
    ['是不是把上个月的也算进去了？', '先月の分も入ってませんか。', 'Did last month get counted in as well?'],
    ['啊，真的。', 'あ、本当だ。', 'Oh, you are right.'],
    ['还好你发现了。', '気づいてくれて助かりました。', 'Good thing you noticed.'],
    ['课长知道你还在吗？', '課長は、まだいること知ってるんですか。', 'Does the section chief know you are still here?'],
    ['他七点就走了。', '七時に帰りましたよ。', 'He left at seven.'],
    ['楼下的灯都关了。', '下の階はもう真っ暗ですね。', 'The floor below is already dark.'],
    ['我去买两杯咖啡。', 'コーヒー、二つ買ってきます。', 'I will get us two coffees.'],
    ['要不加糖的。', '砂糖なしで。', 'No sugar, please.'],
    ['我记得。', '覚えてますよ。', 'I remember.'],
  ],
  // The neighbour.
  [
    ['不好意思，这是你的包裹吧？', 'すみません、これ、お宅の荷物ですよね。', 'Excuse me, is this parcel yours?'],
    ['送错到我家门口了。', 'うちの前に置いてあって。', 'It was left at my door.'],
    ['真是谢谢你。', 'わざわざありがとうございます。', 'Thank you so much.'],
    ['你是上个月搬来的吧？', '先月越してこられた方ですよね。', 'You moved in last month, did you not?'],
    ['对，还没来得及打招呼。', 'はい、ご挨拶が遅れました。', 'Yes. I am sorry I have not said hello.'],
    [
      '墙有点薄，晚上吵到你了吗？',
      '壁が薄いから、夜うるさくなかったですか。',
      'The walls are thin. Were we noisy at night?',
    ],
    [
      '没有，倒是常听到钢琴声。',
      'いいえ、ピアノの音はよく聞こえますけど。',
      'Not at all, though I often hear a piano.',
    ],
    ['那是我在练习，不好意思。', '私の練習です。すみません。', 'That is me practising. I am sorry.'],
    ['不会，我很喜欢。', 'いえ、好きですよ。', 'No, I like it.'],
    ['那首曲子叫什么？', 'あの曲、何ていうんですか。', 'What is that piece called?'],
    ['我自己写的，还没有名字。', '自分で作ったんです。まだ名前はなくて。', 'I wrote it myself. It has no name yet.'],
    ['等有了名字，告诉我吧。', '名前がついたら、教えてください。', 'Tell me when it has one.'],
  ],
  // The end of summer, by the sea.
  [
    ['海风好舒服。', '海風が気持ちいいですね。', 'The sea breeze feels lovely.'],
    ['小时候每年夏天都来这里。', '子供の頃、毎年夏はここに来てました。', 'I came here every summer as a child.'],
    ['那家刨冰店还在吗？', 'あのかき氷屋さん、まだありますか。', 'Is that shaved-ice shop still there?'],
    ['前年关门了。', 'おととし閉まりました。', 'It closed the year before last.'],
    ['真可惜。', '残念ですね。', 'What a shame.'],
    [
      '老板娘搬去女儿家了。',
      'おかみさんは娘さんのところに引っ越したそうです。',
      'The owner moved in with her daughter.',
    ],
    ['晚上有烟花吗？', '夜は花火、ありますか。', 'Are there fireworks tonight?'],
    ['八点开始。', '八時からです。', 'They start at eight.'],
    UNCLEAR_LINE,
    ['那我们找个好位置。', 'じゃあ、いい場所を探しましょう。', 'Then let us find a good spot.'],
    ['堤坝上面看得最清楚。', '堤防の上が一番よく見えますよ。', 'The view is best from the sea wall.'],
    ['夏天快要结束了。', 'もうすぐ夏も終わりですね。', 'Summer is nearly over.'],
  ],
  // The study.
  [
    ['这些书都是你的？', 'これ、全部あなたの本ですか。', 'Are all these books yours?'],
    ['大部分是祖父留下的。', 'ほとんど祖父が遺したものです。', 'Most of them were my grandfather’s.'],
    ['可以随便看看吗？', '少し見てもいいですか。', 'May I look around?'],
    ['请便，小心别碰掉。', 'どうぞ。落とさないように気をつけて。', 'Go ahead. Mind they do not fall.'],
    ['这本书里夹着一张纸条。', 'この本、メモが挟まってます。', 'There is a note tucked in this book.'],
    ['上面写着什么？', '何て書いてあります？', 'What does it say?'],
    ['只有一个日期。', '日付だけです。', 'Just a date.'],
    ['那天是我出生的日子。', 'それ、私が生まれた日です。', 'That is the day I was born.'],
    ['你祖父一定很疼你。', 'おじいさん、あなたのことが可愛かったんですね。', 'Your grandfather must have adored you.'],
    [
      '他话很少，我一直以为他不在乎。',
      '無口な人で、ずっと関心がないんだと思ってました。',
      'He rarely spoke. I always thought he did not care.',
    ],
    ['书房的钥匙一直是他保管的。', '書斎の鍵は、ずっと祖父が持ってたんです。', 'He always kept the key to the study.'],
    ['现在交给你了。', '今は、あなたが持ってるんですね。', 'And now it is yours.'],
  ],
  // Ten years on.
  [
    ['大家都到齐了吗？', 'みんな揃いましたか。', 'Is everyone here?'],
    ['还差两个人。', 'あと二人です。', 'Two more to come.'],
    ['班长还是那么准时。', '委員長は相変わらず時間に正確だね。', 'Our class president is as punctual as ever.'],
    ['毕业多少年了？', '卒業して何年になる？', 'How many years since we left school?'],
    ['整整十年。', 'ちょうど十年。', 'Ten years exactly.'],
    ['你现在在做什么工作？', '今、何の仕事をしてるの？', 'What do you do these days?'],
    ['在出版社做编辑。', '出版社で編集をしてる。', 'I am an editor at a publisher.'],
    ['你以前就爱看书。', '昔から本が好きだったもんね。', 'You always loved books.'],
    ['那时候你坐在我后面。', 'あの頃、私の後ろの席だったよね。', 'You sat behind me back then.'],
    ['你还记得啊。', '覚えてたんだ。', 'You remember that.'],
    ['怎么会忘。', '忘れるわけないよ。', 'How could I forget?'],
    ['来，先干一杯。', 'さあ、まずは乾杯しよう。', 'Come on, a toast first.'],
    ['为了这十年。', 'この十年に。', 'To ten years.'],
  ],
  // Cooking dinner.
  [
    ['我来帮忙吧。', '手伝いますよ。', 'Let me help.'],
    ['那你切一下葱。', 'じゃあ、ねぎを切ってください。', 'Then chop the spring onions.'],
    ['要切多细？', 'どのくらい細かく？', 'How fine?'],
    ['随你。', 'お好きに。', 'However you like.'],
    ['汤好香啊。', 'お味噌汁、いい匂いですね。', 'The soup smells wonderful.'],
    ['是我母亲教我的。', '母に教わったんです。', 'My mother taught me.'],
    ['盐放了吗？', '塩、入れました？', 'Did you add the salt?'],
    ['好像放了两次。', '二回入れたかも。', 'I may have added it twice.'],
    ['尝尝看。', '味見してみて。', 'Have a taste.'],
    ['刚刚好。', 'ちょうどいいです。', 'It is just right.'],
    ['你说谎的时候会眨眼。', '嘘をつくとき、まばたきするよね。', 'You blink when you lie.'],
    ['那就多加点水吧。', 'じゃあ、お水を足しましょう。', 'Then let us add some water.'],
  ],
  // A call with a bad signal.
  [
    ['喂，听得见吗？', 'もしもし、聞こえますか。', 'Hello, can you hear me?'],
    ['信号不太好。', '電波が悪いみたいです。', 'The signal is bad.'],
    ['我现在在外面。', '今、外にいるんです。', 'I am outside right now.'],
    UNCLEAR_LINE,
    ['你说什么？', '何て言いました？', 'What did you say?'],
    ['我说，明天的事取消了。', '明日の件、なくなったって言ったんです。', 'I said tomorrow is off.'],
    ['怎么突然取消了？', 'どうして急に？', 'Why so suddenly?'],
    ['见面再跟你解释。', '会ってから説明します。', 'I will explain when I see you.'],
    ['那什么时候见？', 'じゃあ、いつ会えますか。', 'Then when can we meet?'],
    ['周六下午可以吗？', '土曜の午後はどうですか。', 'How about Saturday afternoon?'],
    ['好，老地方见。', 'はい、いつもの場所で。', 'All right, the usual place.'],
    ['别又迟到了。', 'また遅れないでくださいね。', 'Do not be late again.'],
  ],
  // Home for a visit.
  [
    ['我回来了。', 'ただいま。', 'I am home.'],
    ['怎么没说一声就回来了？', '連絡もしないで、どうしたの。', 'Why did you not tell us you were coming?'],
    ['想给你们一个惊喜。', '驚かせようと思って。', 'I wanted to surprise you.'],
    [
      '你爸去钓鱼了，晚上才回来。',
      'お父さんは釣りに行ってて、夜まで帰らないよ。',
      'Your father has gone fishing. He will be back tonight.',
    ],
    ['他还是每周都去啊。', '相変わらず毎週行ってるんだ。', 'He still goes every week.'],
    ['院子里的柿子熟了。', '庭の柿が熟したよ。', 'The persimmons in the garden are ripe.'],
    ['我去摘几个。', 'いくつか取ってくる。', 'I will pick a few.'],
    ['小心梯子。', 'はしごに気をつけて。', 'Careful on the ladder.'],
    ['你的房间我一直没动。', 'あなたの部屋、そのままにしてあるよ。', 'I have left your room as it was.'],
    ['墙上的海报还在？', '壁のポスターもまだある？', 'Is the poster still on the wall?'],
    ['你自己去看。', '自分で見てきなさい。', 'Go and see for yourself.'],
    ['这次能住几天？', '今回は何日いられるの？', 'How many days can you stay this time?'],
  ],
  // Arriving at an inn.
  [
    ['欢迎光临。', 'いらっしゃいませ。', 'Welcome.'],
    ['我预约了今晚的房间。', '今夜、予約している者です。', 'I have a reservation for tonight.'],
    ['请在这里写一下名字。', 'こちらにお名前をお願いします。', 'Please write your name here.'],
    ['房间在二楼，可以看到河。', 'お部屋は二階で、川が見えます。', 'Your room is upstairs, looking over the river.'],
    ['晚饭七点送到房间。', 'お夕食は七時にお部屋へお持ちします。', 'Dinner will be brought to your room at seven.'],
    ['早饭几点开始？', '朝ご飯は何時からですか。', 'What time is breakfast?'],
    ['七点到九点。', '七時から九時までです。', 'From seven until nine.'],
    ['这一带晚上很安静。', 'このあたりは夜、とても静かですよ。', 'It is very quiet around here at night.'],
    ['有地图吗？', '地図はありますか。', 'Do you have a map?'],
    ['明天早上想去看看瀑布。', '明日の朝、滝を見に行きたくて。', 'I would like to see the waterfall tomorrow morning.'],
    [
      '沿着河往上走二十分钟就到。',
      '川沿いに二十分ほど登ればすぐです。',
      'Follow the river upstream for twenty minutes.',
    ],
    ['请慢慢休息。', 'どうぞごゆっくり。', 'Please make yourself at home.'],
  ],
  // Moving in.
  [
    ['箱子都搬完了吗？', '箱、全部運び終わりました？', 'Are all the boxes in?'],
    ['还剩厨房那几个。', '台所のがまだ残ってます。', 'Just the ones from the kitchen.'],
    ['这个写着“小心轻放”。', 'これ、「取扱注意」って書いてありますよ。', 'This one says "handle with care".'],
    ['里面是外婆的茶杯。', '中は祖母の湯呑みです。', 'My grandmother’s teacups are in there.'],
    ['放在窗边怎么样？', '窓際に置くのはどうですか。', 'How about by the window?'],
    ['早上阳光很好。', '朝は日当たりがいいんです。', 'It gets lovely morning sun.'],
    ['窗帘还没买。', 'カーテン、まだ買ってないんです。', 'I have not bought curtains yet.'],
    ['明天一起去挑吧。', '明日、一緒に選びに行きましょう。', 'Let us choose some together tomorrow.'],
    ['你喜欢什么颜色？', '何色が好きですか。', 'What colour do you like?'],
    ['浅一点的就好。', '明るめの色がいいです。', 'Something light.'],
    ['这里终于像个家了。', 'やっと家らしくなりましたね。', 'It finally feels like a home.'],
    ['先休息一下吧。', 'ちょっと休憩しましょう。', 'Let us take a break.'],
  ],
  // A walk before midnight.
  [
    ['要不要出去走走？', '少し歩きませんか。', 'Shall we go for a walk?'],
    ['都快十二点了。', 'もうすぐ十二時ですよ。', 'It is nearly midnight.'],
    ['街角的小店还开着。', '角のお店なら、まだ開いてますよ。', 'The shop on the corner is still open.'],
    ['我想吃冰淇淋。', 'アイスが食べたいな。', 'I feel like ice cream.'],
    ['这么冷的天？', 'この寒いのに？', 'In this cold?'],
    ['冷天吃才好吃。', '寒い日に食べるのがいいんです。', 'That is when it tastes best.'],
    UNCLEAR_LINE,
    ['你看，月亮好圆。', '見て、月がまんまる。', 'Look, the moon is full.'],
    ['明天应该是晴天。', '明日は晴れそうですね。', 'It should be fine tomorrow.'],
    ['你冷不冷？', '寒くない？', 'Are you cold?'],
    ['有一点。', 'ちょっとだけ。', 'A little.'],
    ['围巾给你。', 'マフラー、どうぞ。', 'Here, take my scarf.'],
  ],
  // The first snow.
  [
    ['下雪了。', '雪だ。', 'It is snowing.'],
    ['今年的第一场雪。', '今年の初雪ですね。', 'The first snow of the year.'],
    ['路上会结冰吧。', '道、凍りそうですね。', 'The roads will ice over.'],
    ['明天恐怕不好走。', '明日は歩きにくそうです。', 'Tomorrow will be hard going.'],
    ['屋顶都白了。', '屋根が真っ白。', 'The roofs have all turned white.'],
    ['小时候总盼着下雪。', '子供の頃は、雪が待ち遠しかったな。', 'As a child I always longed for snow.'],
    ['现在只担心上班的路。', '今は通勤の心配ばかり。', 'Now I only worry about the way to work.'],
    ['我们都长大了啊。', '大人になったんですね、私たち。', 'We have grown up, have we not?'],
    ['暖炉开大一点吧。', 'ストーブ、もう少し強くしましょうか。', 'Shall I turn the stove up a little?'],
    ['手都冻红了。', '手が真っ赤ですよ。', 'Your hands are red with cold.'],
    ['喝点热的吧。', '温かいものでも飲みましょう。', 'Let us have something hot.'],
  ],
  // An old photograph.
  [
    ['这张照片是哪一年的？', 'この写真、何年のですか。', 'What year is this photo from?'],
    ['应该是我上中学的时候。', 'たぶん中学生の頃です。', 'I must have been at middle school.'],
    ['旁边这个人是谁？', '隣の人は誰ですか。', 'Who is this next to you?'],
    ['我表哥，后来去了国外。', 'いとこです。そのあと海外に行きました。', 'My cousin. He moved abroad later.'],
    ['你们长得真像。', 'よく似てますね。', 'You look so alike.'],
    ['大家都这么说。', 'みんなにそう言われます。', 'Everyone says that.'],
    ['还有联系吗？', '今も連絡を取ってますか。', 'Are you still in touch?'],
    ['每年过年寄一张明信片。', '毎年お正月に、はがきが一枚届きます。', 'He sends a postcard every new year.'],
    ['今年还没收到。', '今年はまだ来てません。', 'This year’s has not come yet.'],
    ['也许只是晚了。', '遅れてるだけかもしれませんよ。', 'Perhaps it is only late.'],
    ['嗯，我也这么想。', 'ええ、そう思うことにします。', 'Yes. I will tell myself that.'],
    ['这张可以借我吗？', 'この一枚、借りてもいいですか。', 'May I borrow this one?'],
  ],
  // Three o'clock, as promised.
  [
    ['对不起，我来晚了。', 'すみません、遅くなりました。', 'I am sorry I am late.'],
    ['我也刚到。', '私も今来たところです。', 'I only just arrived myself.'],
    ['你每次都这么说。', 'いつもそう言いますね。', 'You always say that.'],
    ['三点整，一分不差。', '三時ちょうど、ぴったりです。', 'Three o’clock on the dot.'],
    ['还是老样子，一杯红茶？', 'いつもの紅茶でいいですか。', 'The usual, a cup of tea?'],
    ['今天想换换口味。', '今日は違うのにしてみます。', 'I fancy something different today.'],
    ['发生什么好事了？', '何かいいことでもありました？', 'Has something good happened?'],
    ['我换工作了。', '仕事を変えたんです。', 'I changed jobs.'],
    ['真的？恭喜你。', '本当に？おめでとうございます。', 'Really? Congratulations.'],
    [
      '第一个想告诉的就是你。',
      '最初に話したかったのは、あなたなんです。',
      'You are the first person I wanted to tell.',
    ],
    ['下周还是三点？', '来週も三時に？', 'Three o’clock next week too?'],
    ['嗯，说好了。', 'ええ、約束です。', 'Yes, it is a promise.'],
  ],
  // An apology.
  [
    ['我一直想跟你说声对不起。', 'ずっと謝りたかったんです。', 'I have wanted to apologise all this time.'],
    ['已经过去了。', 'もう過ぎたことです。', 'That is in the past now.'],
    ['那天我说的话太过分了。', 'あの日は言い過ぎました。', 'What I said that day went too far.'],
    ['我也有不对的地方。', '私にも悪いところがありました。', 'I was not blameless either.'],
    ['后来我想了很久。', 'あれからずっと考えてたんです。', 'I have thought about it a lot since.'],
    ['你还在生气吗？', 'まだ怒ってますか。', 'Are you still angry?'],
    ['早就不气了。', 'とっくに怒ってませんよ。', 'I stopped being angry long ago.'],
    [
      '那为什么不回我消息？',
      'じゃあ、どうして返事をくれなかったんですか。',
      'Then why did you not answer my messages?',
    ],
    ['不知道该怎么回。', '何て返せばいいか、わからなくて。', 'I did not know what to say.'],
    ['现在知道了吗？', '今はわかりますか。', 'Do you know now?'],
    ['谢谢你还记得。', '覚えていてくれて、ありがとう。', 'Thank you for remembering.'],
    ['我们重新开始吧。', 'もう一度、始めましょう。', 'Let us start again.'],
  ],
  // The next morning.
  [
    ['早上好。', 'おはようございます。', 'Good morning.'],
    ['睡得好吗？', 'よく眠れました？', 'Did you sleep well?'],
    ['好久没睡得这么沉了。', 'こんなにぐっすり眠ったのは久しぶりです。', 'I have not slept so soundly in ages.'],
    ['早饭马上就好。', '朝ご飯、すぐできますよ。', 'Breakfast is almost ready.'],
    ['我来摆碗筷。', 'お箸を並べますね。', 'I will set the table.'],
    ['雨停了。', '雨、やみましたね。', 'The rain has stopped.'],
    [
      '天气预报说下午还会下。',
      '予報だと、午後もまた降るそうです。',
      'The forecast says it will rain again this afternoon.',
    ],
    ['那伞借你。', 'じゃあ、傘を貸しますね。', 'Then borrow my umbrella.'],
    ['下次来的时候还你。', '今度来るときに返します。', 'I will return it next time I come.'],
    ['那就说定了。', 'じゃあ、決まりですね。', 'It is settled, then.'],
    ['今天还要上班吧。', '今日も仕事でしょう。', 'You have work today, I suppose.'],
    ['再坐一会儿也没关系。', 'もう少しいても大丈夫ですよ。', 'You can stay a little longer.'],
  ],
  // Seeing someone off.
  [
    ['就送到这里吧。', 'ここまででいいですよ。', 'This is far enough.'],
    ['车还有五分钟。', 'あと五分で来ます。', 'It comes in five minutes.'],
    ['到了给我发个消息。', '着いたら連絡してください。', 'Send me a message when you arrive.'],
    ['我会的。', 'はい、必ず。', 'I will.'],
    ['东西都带齐了吗？', '忘れ物はないですか。', 'Have you got everything?'],
    ['车票呢？', '切符は？', 'And your ticket?'],
    ['在口袋里。', 'ポケットの中です。', 'In my pocket.'],
    ['下次什么时候回来？', '今度はいつ帰ってきますか。', 'When will you be back?'],
    ['春天吧，樱花开的时候。', '春かな。桜が咲く頃に。', 'In spring, I think, when the cherry trees flower.'],
    ['那我等你。', 'じゃあ、待ってます。', 'Then I will be waiting.'],
    ['路上小心。', '気をつけて。', 'Take care on the way.'],
    ['再见。', 'さようなら。', 'Goodbye.'],
  ],
];
