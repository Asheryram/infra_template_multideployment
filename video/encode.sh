#!/usr/bin/env bash
# The website versions of the film, from out/film-master.mp4 (after `npm run film:render`), into out/deliver/.
set -euo pipefail
cd "$(dirname "$0")/out"
mkdir -p deliver
cp film-master.mp4 deliver/shiplet-film-1080p-master.mp4
ffmpeg -v error -y -i film-master.mp4 -c:v libx264 -preset slow -crf 24 -profile:v high -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart deliver/shiplet-film-1080p.mp4
ffmpeg -v error -y -i film-master.mp4 -vf scale=1280:720:flags=lanczos -c:v libx264 -preset slow -crf 25 -profile:v high -pix_fmt yuv420p -c:a aac -b:a 112k -movflags +faststart deliver/shiplet-film-720p.mp4
ffmpeg -v error -y -i film-master.mp4 -vf scale=1280:720:flags=lanczos -c:v libvpx-vp9 -b:v 0 -crf 36 -deadline good -cpu-used 4 -row-mt 1 -tile-columns 2 -c:a libopus -b:a 96k deliver/shiplet-film-720p.webm
ffmpeg -v error -y -ss 18.9 -i film-master.mp4 -frames:v 1 -q:v 2 deliver/poster-1080.jpg   # the promise: logo, "Know it works before it ships."
ffmpeg -v error -y -i deliver/poster-1080.jpg -vf scale=1280:-1 -q:v 3 deliver/poster-720.jpg
python3 ../captions.py ../src/film/timeline.json deliver/shiplet-film.en.vtt deliver/transcript.md deliver/film-transcript.ts
ls -la deliver
echo "Copy to the site: cp deliver/shiplet-film-{1080p,720p}.mp4 deliver/shiplet-film-720p.webm deliver/shiplet-film.en.vtt deliver/poster-{1080,720}.jpg ../../control-plane/public/film/ && cp deliver/film-transcript.ts ../../control-plane/lib/"
echo "then raise V in control-plane/app/film-player.tsx, so browsers fetch the new files"
