#!/bin/sh
# A short video of the user's own, made up, for trying the local player
# (#/play/local) by hand and for its screenshots: 40 seconds of slow, soft
# lights out of focus (no picture of anything) with a quiet tone, and the same made-up
# dialogue as Chinese and Japanese SubRip files. Line 4 of the Chinese file
# overlaps line 3, as a sign over dialogue does.
#
#   sh apps/ui/src/screens/player/local-sample.sh
#
# Writes into .shots/ next to this script, which git, Prettier and ESLint
# ignore. Needs ffmpeg with libx264 (Homebrew's has it).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out="$here/.shots"
mkdir -p "$out"

# Three soft lights drifting over a dark ground (a lamp, a window, a tail light, out of focus),
# drawn small and scaled up: they are blurred anyway.
b1='exp(-(pow(X-(92+14*sin(T*0.15)),2)+pow(Y-(74+6*cos(T*0.11)),2))/1500)'
b2='exp(-(pow(X-(252-12*sin(T*0.12)),2)+pow(Y-(58+5*sin(T*0.09)),2))/2600)'
b3='exp(-(pow(X-(176+34*sin(T*0.07)),2)+pow(Y-142,2))/420)'
ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "color=c=black:s=320x180:r=24:d=40" \
  -f lavfi -i "sine=frequency=220:sample_rate=48000:duration=40" \
  -filter_complex "[0:v]geq=r='16+196*$b1+52*$b2+150*$b3':g='16+146*$b1+84*$b2+44*$b3':b='20+92*$b1+150*$b2+40*$b3',scale=1280:720:flags=bicubic,noise=alls=7:allf=t,format=yuv420p[v];[1:a]volume=0.04[a]" \
  -map "[v]" -map "[a]" -c:v libx264 -preset veryfast -crf 24 -c:a aac -b:a 64k -movflags +faststart -shortest \
  "$out/sample-film.mp4"

cat > "$out/sample-film.zh.srt" <<'SRT'
1
00:00:01,200 --> 00:00:03,400
好久不见。

2
00:00:04,000 --> 00:00:06,300
你一点都没变。

3
00:00:07,000 --> 00:00:10,200
外面还在下雨吗？

4
00:00:08,000 --> 00:00:11,000
［车站告示：末班车 23:40］

5
00:00:12,000 --> 00:00:14,600
雨小了一点，不过还没停。

6
00:00:16,000 --> 00:00:18,200
进来坐一会儿吧。

7
00:00:19,500 --> 00:00:22,000
那封信，你收到了吗？

8
00:00:24,000 --> 00:00:26,400
收到了，一直放在抽屉里。

9
00:00:28,000 --> 00:00:30,500
我一直想跟你说声对不起。

10
00:00:32,000 --> 00:00:34,200
都过去了。

11
00:00:35,500 --> 00:00:38,000
明天还要上班吧。
SRT

cat > "$out/sample-film.ja.srt" <<'SRT'
1
00:00:01,200 --> 00:00:03,400
お久しぶりです。

2
00:00:04,000 --> 00:00:06,300
全然変わってないね。

3
00:00:07,000 --> 00:00:10,200
外はまだ雨ですか。

4
00:00:12,000 --> 00:00:14,600
少し弱くなったけど、まだ降ってます。

5
00:00:16,000 --> 00:00:18,200
少し上がっていきませんか。

6
00:00:19,500 --> 00:00:22,000
あの手紙、届きましたか。

7
00:00:24,000 --> 00:00:26,400
届きました。ずっと引き出しにしまってあります。

8
00:00:28,000 --> 00:00:30,500
ずっと謝りたかったんです。

9
00:00:32,000 --> 00:00:34,200
もう過ぎたことです。

10
00:00:35,500 --> 00:00:38,000
明日も仕事でしょう。
SRT

echo "$out/sample-film.mp4"
echo "$out/sample-film.zh.srt"
echo "$out/sample-film.ja.srt"
