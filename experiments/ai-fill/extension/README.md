# Luna Preview 0.3 · Ticari araç teklif testi

Ana TNI eklentisi kendi panelinde çalışmaya devam eder. Deneyin ayrı penceresi yalnızca simgeye tıkladığınız sekmeyi okur. Form doldurmaz, seçenek açmaz, sonraki adıma geçmez ve teklif göndermez.

## Yarınki test

1. [Live Testing](http://127.0.0.1:8796/#live) açılmıyorsa [Start AI Fill.command](../Start%20AI%20Fill.command) dosyasını çalıştırın. Alternatif olarak proje kökünde `node experiments/ai-fill/server.mjs` komutunu çalıştırın. Sunucu terminalini test bitene kadar açık tutun. Sunucu anahtarları ortamdan veya kökteki `.env` dosyasından alır.
2. Chrome’da `chrome://extensions` sayfasında yalnızca **TNI · Luna Preview (read only)** kartını yenileyin. İlk kurulumda **Developer mode → Load unpacked** ile [dist/luna-preview](../dist/luna-preview) klasörünü seçin. Sürüm 0.3.0 olmalı.
3. Progressive Express, GEICO Sales Quote veya AmWINS Business Auto içindeki ticari teklif sekmesine gidin. O sekmede Luna Preview simgesine tıklayın. Ayrı pencere açılır. Tekrar tıklarsanız aynı pencereye dönersiniz.
4. **Scenario 01** gibi bir numara seçin. **Choose intake PDF** ile doldurulabilir TNI ticari araç PDF’ini açın. Aynı müşteri için diğer şirketlerde de aynı numarayı ve PDF’i kullanın. Sürücü, araç ve römork sırasını kontrol edin.
5. **Start paid comparison** seçtiğinizde yalnız bu oturumda uygun yeni soruların otomatik gönderimini onaylarsınız. Her grupta en fazla sekiz soru, üç paralel istek, oturumda en fazla 30 grup ve 90 ücretli istek vardır. İki saat veya 500 taramada durur. Bir sorunun aynı adım, kontrol türü ve seçeneklerle tekrarı aynı oturumda tekrar ücret oluşturmaz. Başarısız API çağrıları otomatik tekrarlanmaz.
6. Test penceresini açık bırakın ve teklif sekmesinde normal işinize devam edin. **Observing** yanında adımı kontrol edin. Sürücü veya araç satırı değişmeden önce **Pause** seçin, sonraki satıra geçin, test penceresindeki numarayı güncelleyin ve **Resume** kullanın. Eklenti müşteri kimliğini doğrulamaz. Farklı müşteri için önce oturumu bitirin. Başka sekmeye veya başka bir siteye geçerse yeni teklif sekmesinde simgeyi tekrar açmanız gerekir.
7. **Review** bölümünde uyuşmazlıkları inceleyin. Önerilen müşteri cevapları yalnızca test penceresinde görülebilir. Her motor için **Correct**, **Wrong** ve nedeni, **Unsure** veya **Undo** kullanılabilir. Gerektiğinde **Offline alternatives** altında eşiksiz Gemini sonucunu da puanlayın.
8. **In queue** sıfır olduğunda **Finish session** seçin. Erken bitirirseniz yürüyen grup beklenir, sıradaki gruplar iptal edilir. **Session saved** yazısını bekleyin. Son önerileri kontrol ettikten sonra **Clear intake and reset** seçin veya pencereyi kapatın. Pencereyi erken kapatırsanız son kaydedilen ölçümler kalır, oturum sonradan kesilmiş görünür. Aynı sekmede başka müşteri açmadan önce mutlaka yeni oturum başlatın.

### Ölçümleri okuma

- [Live Testing](http://127.0.0.1:8796/#live) beş saniyede bir yenilenir. Senaryo, şirket ve oturum filtrelerini kullanın. **Sent to all APIs** ortak gönderilen alanlara, **All four rated** dört ana motorun da kesin puanlandığı alanlara odaklanır. İkinci filtre hata oranını değerlendirmeye uygun değildir. İstek ve süre tablosu seçilen oturumların tamamını içerir. İstek günlüğünde eksik adımlar, kısmi okumalar, HTTP yanıtları ve tahmini ücretler ayrıdır.
- Üç API de aynı soru, seçenekler, kontrol türü, şirket, adım ve TNI kavram listesini alır. Yapay zekâ kavramı eşleştirir. PDF’yi ve TNI kurallarını kullanarak seçeneği yerel motor hesaplar. Mevcut motor kendi alan eşleştiricisini kullanır. TNI kontrolleri, okunamayan alanlar ve uygun kavramı olmayan adımlar kapsamı sınırlar.
- **Form differs** ilk açılıştan kalan varsayılanları da içerebilir. **Selection event differs** tarayıcıdan seçim olayı alınan uyuşmazlıkları gösterir. Otomatik değişiklikler de görülebilir. Doğruluk yalnız doğru ve yanlış puanlarından hesaplanır. Acente değerlendirmesi olmadan uyuşmazlık hata sayılmaz. **Improvement priorities** önce puanlanmış hataları, ardından teknik hataları ve araştırılacak olası nedenleri listeler.
- Gemini ve Decisions güven eşiği 0,85. Eşiksiz Gemini aynı ham yanıtı kullanır. Gemini → Luna düşük güven, teknik hata veya acenteye bırakma durumunda Luna’ya bakar. Diğer hibrit önce mevcut motorun doğrudan önerisini korur. Çevrimdışı sonuçlar aynı öneriyi kullandığında kaynağının puanını alır. Simülasyonlar ek istek yapmaz. Ücretler proje fiyatları ve bildirilen token sayılarıyla tahmin edilir. Simülasyonlarda gereken her grup tam ücretle bir kez sayılır, ardışık sağlayıcı süreleri toplanır. Gerçek fatura veya uçtan uca işlem süresi farklı olabilir.
- Sayfa ilk kez sabitlenince, normalde yaklaşık bir saniye içinde okunur. Arka plan zamanlayıcısı kısıtlanabilir. Hızlı geçilen ekranlar, farklı kaynaklı çerçeveler, özel liste bileşenleri veya yüklenmeyen seçenekler kaçabilir. Metin girişleri izlenmez. Radyo, onay kutusu ve standart listelerdeki son görülen seçim tarayıcıda karşılaştırılır.
- PDF, dosya adı, girilen cevaplar ve sayfa adresi tarayıcıda kalır. Yerel geçmişte uygun soru etiketleri, kavramlar, anonim sonuç türleri, ölçümler ve puanlar `experiments/ai-fill/.runs/pilot` içinde saklanır. Otomatik metin filtreleri her özel ifadeyi yakalayamaz. **Download anonymous JSON** seçili oturumların kimlik, zaman, soru metni, seçenekler ve müşteri değerleri çıkarılmış özetini ve alan sonuçlarını indirir. Soru listesi filtreleri yalnızca ekranı etkiler. Bu ölçümler hiçbir üretim kuralını otomatik değiştirmez.

## Önceki manuel test modu

Chrome’un yan panel listesinden Luna Preview’ı seçin. Sekme okuma izni için o sekmede simgeye tıklayıp ayrı pencereyi oturum başlatmadan kapatabilirsiniz. Aşağıdaki adımlar yalnız manuel mod içindir.

1. **Choose intake PDF** ile doldurulabilir bir TNI Commercial Quote Application PDF'i seçin. Aktif sürücüyü, aracı ve varsa römorku formdaki satır sırasına göre seçin. **Read current page** ile soruları okuyun. Eklenti şirket sayfasında seçim yapmaz, liste açmaz veya form göndermez.
2. **Existing engine** bölümünde öneriye ve ayrıntılardaki kaynağa bakın. **Ask agent** acenteye bırakılan soruyu, **Confirm** teyit gerektiren öneriyi gösterir.
3. **Luna eligible** ile uygun alanları bulun. Mevcut motorun cevap verdiği uygun alanları da seçebilirsiniz. **Review selection** ile gönderilecek metni kontrol edin. Özel bilgi içeren bir soruyu **Remove** ile çıkarın. **Approve and send to Luna** ile seçtiğiniz en fazla sekiz soruyu tek ücretli istekte sınıflandırın. Luna sorunun anlamını belirler. O anki PDF ve TNI kurallarıyla cevabı yerel motor hesaplar. İki öneri kartta ayrı kalır.
4. Her motorun önerisini **Correct**, **Wrong** veya **Unsure** ile puanlayın. Acenteye bırakmanın doğru olup olmadığını da puanlayabilirsiniz. **Wrong** seçtiğinizde nedeni seçin, varsa doğru TNI kavramını veya **Ask the agent** seçeneğini belirtin ve **Apply feedback** kullanın. **Undo** ile verdiğiniz puanı geri alabilirsiniz.
5. Puanlamadan önce veya sonra **Review & save test** ile kayıt özetine bakın. Riskli sorular otomatik gizlenir. Kalanları **Hide question** ile veya seçeneklerini tek tek **Choose which options to hide** ile gizleyin. Gizli alanların yalnızca sırası ve sonuç türleri tutulur. Tek bir seçeneği gizlemek de yeni Luna gönderimini ve eşleştirmenin yeniden kullanımını engeller. Özel metinleri otomatik filtre her zaman bulamaz. Kaydetmeden önce kontrol edin.
6. **Save test on this Mac** ile bu taramayı onaylayın. Aynı taramadaki sonraki puanlar ve onayladığınız Luna sonuçları otomatik kaydedilir. **Saved on this Mac** yazısını kontrol edin. Sunucuya ulaşılamazsa paneli açık tutun ve **Retry local save** kullanın. Bu işlem Luna'ya tekrar istek göndermez.
7. Sekme, teklif adımı, PDF veya aktif satır değişince taramayı yenileyin. Yeni tarama yeni kayıt onayı gerektirir. Kaydetmeden yeniden okumak, sekme değiştirmek veya paneli kapatmak geçici puanları siler. **Clear intake** panel belleğini temizler. Kaydedilmiş testler Mac'te kalır.

## Manuel test geçmişi

Proje kökünden `node experiments/ai-fill/server.mjs` çalıştırın ve [Manual tests](http://127.0.0.1:8796/#manual) sekmesini açın. **Refresh** kayıtları yeniler. Tablodaki sayılara tıklayarak ilgili soruları inceleyin. **Both judged** yalnız iki motoru da doğru veya yanlış diye puanladığınız soruları karşılaştırır. Doğruluk paydası doğru ve yanlış toplamıdır. Okuma hataları, puansız ve belirsiz sonuçlar bu orana girmez. Hiç alan bulunamayan veya kısmi taramalar ayrıca listelenir.

**Approval queue** içinde uygun soruların doğru işaretlenmiş eşleştirmelerini ve açık eşleştirme düzeltmelerini kontrol edin. **Approve reuse** ile onaylayın, **Dismiss** ile kenara ayırın. **Approved → Revoke approval** onayı geri çeker. Çelişen eşleştirmeler **Conflicts** bölümünde tutulur ve kullanılmaz. Cevap seçimi ve TNI kuralı hataları inceleme amacıyla tutulur. Otomatik kural değişikliği veya model eğitimi yapılmaz.

Bir sonraki okumada şirket, adım, soru metni, kontrol türü ve seçenek sırası birebir aynıysa uygun kartta **Approved mapping** satırı görünür. Cevap güncel PDF ile yeniden hesaplanır. Bu satır iki motorun skoruna katılmaz. Daha önce okunan sayfanın yenilenmesi gerekir.

## Manuel modun kapsamı

- Progressive Express, GEICO Sales quote ve AmWINS Business Auto adımlarını destekler. Portal, giriş ekranı, kişisel araç başvurusu ve taranmış düz PDF kapsam dışıdır. Şirket sayfası bir alanın seçeneklerini DOM'a yüklememişse, araç açılır listeyi zorla açmaz. Seçenekleri eksik alanlar, bağlanamayan tekrarlı satırlar, durdurulan adımlar ve belirsiz sorular acenteye bırakılır.
- Okuma anlıktır. Tıklama veya sürekli izleme yoktur. Sayfa bilgileri, görünen alanlar ve seçenekler onay sırasında yeniden kontrol edilir. Uyuşmazlıkta gönderim durur. Bu kontrol müşteri kimliğini doğrulamaz. Doğru teklif ve PDF'yi seçtiğinizi kontrol edin.
- PDF ve cevaplar tarayıcı belleğindedir. Seçilmiş dosya ve adı, müşteri cevapları, form değerleri ve URL geçmişe yazılmaz. Onaylı Luna isteği yalnızca şirket, adım, görünür soru, kontrol türü ve seçenekleri içerir. Sunucu buna TNI kavram listesini ekler. Özel bilgi filtreleri her serbest metni tanıyamaz. Onaydan önce metni kontrol edin.
- Yerel önizleme sunucusuz da çalışır. Okuma sırasında onaylı kütüphane boş bir istekle yalnızca yerel sunucudan alınır. Testi kaydetmek ve onay kuyruğunu kullanmak için OpenAI anahtarı gerekmez. Geçmiş Git dışında, kullanıcıya özel izinlerle `experiments/ai-fill/.runs/live/tests.json` dosyasında saklanır. Aynı Mac'te yerel sunucuya erişebilenler anonimleştirilmiş geçmişi görebilir.
- Sunucu yalnızca `127.0.0.1:8796` üzerinden erişilir. API anahtarı sunucuda kalır. Eklentinin adresine ayrılmış istek yolu `/api/preview/luna` olup otomatik tekrar yapılmaz.

## Geliştirme ve doğrulama

Proje kökünden çalıştırın.

```sh
node experiments/ai-fill/extension/build.mjs
node --test experiments/ai-fill/*.test.mjs
node experiments/ai-fill/extension/check.mjs
node_modules/.bin/tsc -p experiments/ai-fill
```

Derleme yalnızca deneyin `dist/luna-preview` klasörünü yeniler. Kurulu kopyayı güncellemek için tarayıcının eklenti sayfasından yalnızca Luna Preview'ı yeniden yükleyin.

Tarayıcı testi dış ağ erişimi kapalı geçici bir Chromium profili kullanır. Panelin HTML sayfasını uzantı bağlamında açar. Sadece test kopyasında, tarayıcı simgesine tıklamak yerine üç sahte sayfa için erişim verir. Progressive örneği sentetiktir. GEICO ve AmWINS örnekleri depodaki kaydedilmiş işaretlemeyi kullanır. Testte üç sağlayıcı da simüle edilir. Ayrı pencerenin açılışı, aynı sekmede yeniden kullanımı, adım değişikliği, seçim olayı, puanlar ve kimliksiz indirme de sınanır. Kayıt, kesintiden sonra yeniden deneme, onay kuyruğu, yeniden kullanım ve onay iptali geçici sunucu ve ayrı kayıt klasöründe denenir. Canlı giriş, gerçek müşteri PDF'i, gerçek ücretli istek ve üretim sayfalarında başarılı çalışma sınanmamıştır.
