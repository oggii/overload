P=$(node -p "JSON.parse(require('fs').readFileSync('probes/search.json','utf8')).puuid")
G=$(node -p "JSON.parse(require('fs').readFileSync('probes/mh.json','utf8')).matches[0].gameId")
MAXSHAPE=1500 timeout 100 node tools/re/probe.mjs "popular=/v1/live/popular-games" "match=/v1/players/$P/match/EUW1_$G" "lens=/v1/lens/$P?lane=middle" "bestchamps=/v1/players/$P/widgets/best-champs" "playedwith=/v1/players/$P/widgets/played-with" "versus=/v1/players/$P/champions/versus?championName=Ryze" "otp=/v1/leaderboards/champions/Ryze?platform=euw1"
