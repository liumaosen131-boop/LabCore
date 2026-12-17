$ErrorActionPreference = 'Stop'
Write-Host '=== start download Cocos Creator 3.8.6 ==='
$u = 'https://download.cocos.com/CocosCreator/v3.8.6/CocosCreator-v3.8.6-win-032501.zip'
curl.exe -L --retry 3 -o C:\cocos.zip $u
Write-Host ('=== done size=' + (Get-Item C:\cocos.zip).Length)
