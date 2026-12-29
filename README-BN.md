# IMRAN TRANSCODE — সেটআপ নির্দেশিকা

এটি একটি প্রাথমিক, চালানোর উপযোগী ওয়েব অ্যাপ। এতে বাংলা UI, HQ / Enhanced / Custom ট্রান্সকোডিং, MP4 ডাউনলোড এবং Telegram channel membership check-এর সার্ভার রুট আছে।

## যা লাগবে
- Node.js 18 বা তার পরের সংস্করণ
- FFmpeg সার্ভারে ইনস্টল করা
- একটি পাবলিক VPS/Node hosting (FFmpeg চালাতে পারে এমন)
- Telegram Bot এবং আপনার চ্যানেলের numeric ID

## লোকালি চালানো
1. ZIP ফাইল Extract করুন।
2. `.env.example` কপি করে `.env` নামে রাখুন।
3. `.env`-এ `TELEGRAM_BOT_TOKEN` ও `TELEGRAM_CHANNEL_ID` বসান।
4. আপনার Telegram Bot-কে চ্যানেলে Administrator করুন। সদস্যপদ যাচাইয়ের জন্য Bot-কে চ্যানেলের সদস্য তালিকা দেখার অনুমতি থাকতে হবে।
5. Node.js ও FFmpeg ইনস্টল করুন।
6. টার্মিনালে চালান:
   ```bash
   npm install
   npm start
   ```
7. ব্রাউজারে `http://localhost:3000` খুলুন।

## Telegram সেটআপ
- @BotFather থেকে Bot তৈরি করে token নিন। Token গোপন রাখুন; ওয়েবসাইটের ফ্রন্টএন্ডে দেবেন না।
- Bot-কে আপনার চ্যানেলে Admin করুন।
- Telegram channel-এর numeric ID `TELEGRAM_CHANNEL_ID`-এ দিন (সাধারণত `-100` দিয়ে শুরু)।
- আপনার দেওয়া invite link ওয়েবসাইটে আগে থেকেই বসানো আছে।
- ব্যবহারকারীকে তার numeric Telegram User ID দিতে হবে। Bot API দিয়ে `getChatMember` যাচাই করা হয়।
- Private invite link থেকে Channel ID বা user-এর membership status পাওয়া যায় না। তাই Channel ID ও Admin Bot আবশ্যক।

## পাবলিক ওয়েবসাইটে প্রকাশ
এই প্রকল্পটি ZIP আকারে হোস্টিংয়ে আপলোড করে Node app হিসেবে চালাতে হবে। হোস্টিংয়ে Node.js, FFmpeg, পর্যাপ্ত ডিস্ক স্পেস এবং বড় ফাইল আপলোডের অনুমতি থাকতে হবে। সাধারণ static hosting-এ ভিডিও প্রসেসিং চলবে না।

## গুরুত্বপূর্ণ সীমাবদ্ধতা ও নিরাপত্তা
- এই starter version-এ কোনো account system নেই। Telegram ID যাচাই করা হয়, কিন্তু এটি পূর্ণাঙ্গ abuse prevention নয়। পাবলিক লঞ্চের আগে rate limiting, queue, file scanning, HTTPS, monitoring এবং storage cleanup যোগ করুন।
- সার্ভারের temporary disk-এ আপলোড/আউটপুট রাখা হয়; সার্ভার রিস্টার্টে temporary files মুছে যেতে পারে।
- 500MB upload limit ডিফল্ট; hosting plan-এর সীমা কম হলে `MAX_UPLOAD_MB` কমান।
- HQ/Enhanced নামগুলো preset-এর নাম; এগুলো TikTok-এ নির্দিষ্ট quality নিশ্চিত করে না। আউটপুটের রেজোলিউশন/FPS মূল ভিডিওর ওপর নির্ভর করে। কোডটি source frame rate ও dimension ধরে রাখে; 1080p/60FPS বানিয়ে দেওয়ার দাবি করে না।
- বড় ভিডিওর জন্য CPU/RAM/ডিস্ক প্রয়োজন। ফ্রি hosting-এ এটি নির্ভরযোগ্যভাবে চলবে না।
- Bot Token কখনো কারও সঙ্গে বা GitHub-এ শেয়ার করবেন না। `.env` ফাইল প্রকাশ করবেন না।
