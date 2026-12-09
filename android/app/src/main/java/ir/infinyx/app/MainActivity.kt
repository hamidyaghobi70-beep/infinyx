package ir.infinyx.app
import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject

private val Ink=Color(0xFF070A11)
private val Panel=Color(0xFF141D2C)
private val Orange=Color(0xFFFF781F)
private val Blue=Color(0xFF36B9FF)
private val Purple=Color(0xFF9A78FF)
private val Muted=Color(0xFF9AA9BE)
private val White=Color(0xFFF5F7FC)
private val pages=listOf("خانه","محصولات","سفارش‌ها","فرصت‌ها","مشتریان","ویترین","تحلیل فروش","امور مالی","دستیار","استودیوی عکس","پشتیبانی","قوانین","تنظیمات")

private data class Category(val title:String,val rate:Double,val subcategories:List<String>)
private object CategoryCatalog {
 val all=listOf(
  Category("پوشاک / کیف / کفش",7.0,listOf("زنانه","مردانه","بچگانه","کیف","کفش","لباس ورزشی","لباس زیر","پارچه و منسوجات")),
  Category("زیورآلات / اکسسوری / تزئینی",7.0,listOf("طلا و نقره","بدلیجات","ساعت","عینک","اکسسوری مو","اکسسوری پوشاک","لوازم تزئینی")),
  Category("صنایع‌دستی / دست‌ساز",7.0,listOf("سفال و سرامیک","بافتنی و قلاب‌بافی","چرم‌دوزی","میناکاری و قلم‌زنی","محصولات چوبی","بافته‌های سنتی","هنرهای دستی دیگر")),
  Category("آرایشی / بهداشتی / مراقبت شخصی",6.0,listOf("آرایش صورت","مراقبت پوست","مراقبت مو","عطر و ادکلن","بهداشت فردی","محصولات بهداشتی")),
  Category("خانه / آشپزخانه / دکوراسیون",6.0,listOf("ظروف و سرویس","لوازم آشپزخانه","دکوراتیو","روشنایی","منسوجات خانه","نظم‌دهنده و نگهدارنده")),
  Category("اسباب‌بازی / کودک",6.0,listOf("اسباب‌بازی آموزشی","بازی فکری","عروسک و فیگور","لوازم نوزاد","لوازم کودک","بازی و سرگرمی کودک")),
  Category("کتاب / لوازم‌التحریر",6.0,listOf("کتاب","دفتر و کاغذ","نوشت‌افزار","لوازم هنری","لوازم اداری")),
  Category("مواد غذایی / خوراکی خانگی",5.0,listOf("شیرینی و کیک","تنقلات","مواد غذایی خشک","چاشنی و ادویه","محصولات خانگی","نوشیدنی و دمنوش")),
  Category("ابزار / تجهیزات / قطعات",5.0,listOf("ابزار دستی","ابزار برقی","قطعات یدکی","تجهیزات فنی","تجهیزات صنعتی","تجهیزات ایمنی")),
  Category("لوازم جانبی موبایل / کامپیوتر",5.0,listOf("قاب و محافظ","شارژر و کابل","هدفون و اسپیکر","لوازم جانبی کامپیوتر","حافظه و ذخیره‌سازی","تجهیزات شبکه")),
  Category("موبایل / لپ‌تاپ / دیجیتال گران‌قیمت",3.5,listOf("موبایل","تبلت","لپ‌تاپ","کامپیوتر","دوربین","تجهیزات دیجیتال")),
  Category("ورزشی / سرگرمی",6.0,listOf("پوشاک ورزشی","تجهیزات ورزشی","لوازم سفر و کمپ","بازی و سرگرمی","موسیقی و ساز")),
  Category("سفارشی / هدیه",7.0,listOf("هدیه شخصی‌سازی‌شده","چاپ سفارشی","باکس هدیه","محصول مناسبتی","کارت و یادبود")),
  Category("خودرو / موتورسیکلت",3.0,listOf("قطعات خودرو","لوازم جانبی خودرو","قطعات موتورسیکلت","لوازم جانبی موتورسیکلت","تجهیزات نگهداری")),
  Category("لوازم خانگی برقی",3.0,listOf("لوازم کوچک برقی","لوازم بزرگ برقی","تهویه و سرمایش","نظافت و شست‌وشو","قطعات و لوازم جانبی")),
  Category("مبلمان / کالای خواب",4.0,listOf("مبلمان","میز و صندلی","تخت و سرویس خواب","تشک و کالای خواب","فرش و قالیچه","کمد و قفسه")),
  Category("سفر / گردشگری / تفریح",6.0,listOf("اقامت و رزرو","تور و گردشگری","تفریحات و سرگرمی","بلیط و رویداد","تجربه و فعالیت تفریحی")),
  Category("خدمات و محصولات دیجیتال",6.0,listOf("خدمات آموزشی","طراحی و تولید محتوا","نرم‌افزار و فایل دیجیتال","خدمات تخصصی","خدمات آنلاین")),
  Category("سایر کالاها",5.0,listOf("سایر محصولات مجاز","کالای متفرقه"))
 )
 fun find(title:String)=all.firstOrNull{it.title==title}?:all.last()
}
private fun formatRate(rate:Double)=if(rate%1.0==0.0) rate.toInt().toString()+"٪" else String.format(java.util.Locale.US,"%.1f",rate)+"٪"

private data class Product(val id:Long,val name:String,val price:Long,val stock:Int,val category:String,val subcategory:String="عمومی")
private data class DemoOrder(val id:String,val item:String,val amount:Long,val status:String)
class MainActivity:ComponentActivity(){override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);setContent{RinovyxApp()}}}

@Composable private fun RinovyxApp(){
 val ctx=LocalContext.current
 val prefs= remember{ctx.getSharedPreferences("rinovyx_store",Context.MODE_PRIVATE)}
 var products by remember{mutableStateOf(loadProducts(prefs))}
 var page by remember{mutableStateOf("خانه")}
 var store by remember{mutableStateOf(prefs.getString("store_name","فروشگاه من")?:"فروشگاه من")}
 var q by remember{mutableStateOf("")}
 var answer by remember{mutableStateOf("")}
 var ticket by remember{mutableStateOf("")}
 var info by remember{mutableStateOf("")}
 val orders= remember{listOf(DemoOrder("RX-2084","کیف دست‌دوز",1250000,"رسید در انتظار بررسی"),DemoOrder("RX-2083","ست رومیزی",780000,"در حال آماده‌سازی"),DemoOrder("RX-2082","چراغ دکوراتیو",2190000,"تحویل به شرکت ارسال"),DemoOrder("RX-2081","ظرف سفالی",640000,"تحویل‌شده"))}
 fun persist(list:List<Product>){val a=JSONArray();list.forEach{a.put(JSONObject().put("id",it.id).put("name",it.name).put("price",it.price).put("stock",it.stock).put("category",it.category).put("subcategory",it.subcategory))};prefs.edit().putString("products",a.toString()).apply()}
 MaterialTheme(colorScheme=darkColorScheme(primary=Orange,background=Ink,surface=Panel)){
 CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl){
 Column(Modifier.fillMaxSize().background(Ink).padding(horizontal=13.dp)){
  Row(Modifier.fillMaxWidth().padding(top=13.dp,bottom=8.dp),verticalAlignment=Alignment.CenterVertically){
   Row(Modifier.weight(1f),verticalAlignment=Alignment.CenterVertically){BrandMark();Spacer(Modifier.width(10.dp));Column{Text("RINOVYX",color=Orange,fontWeight=FontWeight.Black,style=MaterialTheme.typography.headlineSmall);Text("آینده همینجاست",color=Muted,style=MaterialTheme.typography.labelSmall)}}
   Surface(color=Panel,shape=RoundedCornerShape(30.dp)){Text("نسخه آزمایشی",color=Blue,modifier=Modifier.padding(10.dp),style=MaterialTheme.typography.labelSmall)}
  }
  Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(6.dp)){pages.forEach{FilterChip(selected=page==it,onClick={page=it;info=""},label={Text(it,maxLines=1)})}}
  if(info.isNotBlank())Text(info,color=Color(0xFF43D6A0),style=MaterialTheme.typography.labelSmall)
  Spacer(Modifier.height(7.dp))
  Box(Modifier.weight(1f)){
   when(page){
    "خانه"->Dashboard(store,products,orders){page=it}
    "محصولات"->ProductsPage(products,{n,p,s,c,sub->val next=products+Product(System.currentTimeMillis(),n,p,s,c,sub);products=next;persist(next);info="محصول در حافظه همین دستگاه ذخیره شد."},{id->val next=products.filterNot{it.id==id};products=next;persist(next)})
    "سفارش‌ها"->OrdersPage(orders)
    "فرصت‌ها"->OpportunitiesPage()
    "مشتریان"->CustomersPage()
    "ویترین"->ShowcasePage(products)
    "تحلیل فروش"->AnalyticsPage(products,orders)
    "امور مالی"->FinancePage()
    "دستیار"->AssistantPage(q,{q=it},answer){answer=answerLocal(q,products,orders)}
    "استودیوی عکس"->PhotoPage()
    "پشتیبانی"->SupportPage(ticket,{ticket=it}){info="درخواست آزمایشی ثبت شد؛ اتصال پشتیبانی فعال نیست."}
    "قوانین"->RulesPage()
    "تنظیمات"->SettingsPage(store,{store=it;prefs.edit().putString("store_name",it).apply();info="نام فروشگاه ذخیره شد."})
   }
  }
  NavigationBar(containerColor=Panel){listOf("خانه","سفارش‌ها","دستیار","مشتریان","تنظیمات").forEach{n->NavigationBarItem(selected=page==n,onClick={page=n},icon={Text(when(n){"خانه"->"⌂";"سفارش‌ها"->"▤";"دستیار"->"✦";"مشتریان"->"◎";else->"⚙"},color=if(page==n)Orange else Muted)},label={Text(n,style=MaterialTheme.typography.labelSmall)})}}
  Text("محیط محلی آزمایشی • بدون اتصال سرور یا پرداخت واقعی",color=Muted,style=MaterialTheme.typography.labelSmall,modifier=Modifier.fillMaxWidth().padding(vertical=4.dp))
 }
 }}}
@Composable private fun BrandMark(){Box(Modifier.size(42.dp).background(Panel,RoundedCornerShape(12.dp)),contentAlignment=Alignment.Center){Text("R",color=Orange,fontWeight=FontWeight.Black,style=MaterialTheme.typography.headlineMedium);Box(Modifier.align(Alignment.BottomEnd).padding(6.dp).size(7.dp).background(Blue,RoundedCornerShape(2.dp)))}}
@Composable private fun PanelBox(mod:Modifier=Modifier,content:@Composable ColumnScope.()->Unit){Surface(color=Panel,shape=RoundedCornerShape(15.dp),modifier=mod.fillMaxWidth()){Column(Modifier.padding(12.dp),verticalArrangement=Arrangement.spacedBy(5.dp),content=content)}}
@Composable private fun Metric(label:String,value:String,color:Color,mod:Modifier=Modifier){PanelBox(mod){Text(label,color=Muted,style=MaterialTheme.typography.labelSmall);Text(value,color=color,style=MaterialTheme.typography.headlineSmall,fontWeight=FontWeight.Bold)}}
@Composable private fun Dashboard(store:String,products:List<Product>,orders:List<DemoOrder>,go:(String)->Unit){
 LazyColumn(verticalArrangement=Arrangement.spacedBy(9.dp),contentPadding=PaddingValues(bottom=10.dp)){
  item{Text("سلام، "+store,color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold);Text("نمای کلی فروشگاه",color=Muted)}
  item{Row(horizontalArrangement=Arrangement.spacedBy(7.dp)){Metric("محصول فعال",products.size.toString()+"/20",Orange,Modifier.weight(1f));Metric("سفارش باز",orders.count{it.status!="تحویل‌شده"}.toString(),Blue,Modifier.weight(1f));Metric("موجودی کم",products.count{it.stock<5}.toString(),Purple,Modifier.weight(1f))}}
  item{PanelBox{Text("عملکرد هفت روز اخیر",color=White,fontWeight=FontWeight.Bold);Row(Modifier.fillMaxWidth().height(75.dp),horizontalArrangement=Arrangement.spacedBy(8.dp),verticalAlignment=Alignment.Bottom){listOf(30,48,38,64,45,72,55).forEachIndexed{i,h->Column(Modifier.weight(1f),horizontalAlignment=Alignment.CenterHorizontally){Box(Modifier.fillMaxWidth().height(h.dp).background(if(i==5)Orange else Color(0xFF293951),RoundedCornerShape(5.dp)));Text(listOf("ش","ی","د","س","چ","پ","ج")[i],color=Muted,style=MaterialTheme.typography.labelSmall)}}};Text("نمودار نمایشی، بدون داده فروش زنده",color=Muted,style=MaterialTheme.typography.labelSmall)}}
  item{Text("دسترسی سریع",color=White,fontWeight=FontWeight.Bold)}
  item{Column(verticalArrangement=Arrangement.spacedBy(5.dp)){listOf(listOf("محصولات","سفارش‌ها","فرصت‌ها"),listOf("ویترین","تحلیل فروش","امور مالی"),listOf("استودیوی عکس","پشتیبانی","قوانین")).forEach{r->Row(horizontalArrangement=Arrangement.spacedBy(5.dp)){r.forEach{OutlinedButton(onClick={go(it)},modifier=Modifier.weight(1f),contentPadding=PaddingValues(4.dp)){Text(it,style=MaterialTheme.typography.labelSmall,maxLines=1)}}}}}}
  item{Text("آخرین سفارش‌ها",color=White,fontWeight=FontWeight.Bold)}
  items(orders.take(3)){OrderCard(it)}
 }
}
@Composable private fun ProductsPage(products:List<Product>,add:(String,Long,Int,String,String)->Unit,remove:(Long)->Unit){
 var name by remember{mutableStateOf("")}
 var price by remember{mutableStateOf("")}
 var stock by remember{mutableStateOf("1")}
 var category by remember{mutableStateOf(CategoryCatalog.all.first().title)}
 var subcategory by remember{mutableStateOf(CategoryCatalog.all.first().subcategories.first())}
 var categoryOpen by remember{mutableStateOf(false)}
 var subcategoryOpen by remember{mutableStateOf(false)}
 val selected=CategoryCatalog.find(category)
 LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp),contentPadding=PaddingValues(bottom=12.dp)){
  item{Text("مدیریت محصولات",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)}
  item{PanelBox{
   Text("افزودن محصول",color=Orange,fontWeight=FontWeight.Bold)
   OutlinedTextField(name,{name=it},label={Text("نام محصول")},modifier=Modifier.fillMaxWidth(),singleLine=true)
   OutlinedTextField(price,{price=it.filter(Char::isDigit)},label={Text("قیمت به تومان")},keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number),modifier=Modifier.fillMaxWidth(),singleLine=true)
   OutlinedTextField(stock,{stock=it.filter(Char::isDigit)},label={Text("موجودی")},keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number),modifier=Modifier.fillMaxWidth(),singleLine=true)
   Box{
    OutlinedButton(onClick={categoryOpen=true},modifier=Modifier.fillMaxWidth()){Text("دسته‌بندی: "+category)}
    DropdownMenu(expanded=categoryOpen,onDismissRequest={categoryOpen=false},modifier=Modifier.heightIn(max=420.dp)){
     CategoryCatalog.all.forEach{c->DropdownMenuItem(text={Text(c.title)},onClick={category=c.title;subcategory=c.subcategories.first();categoryOpen=false})}
    }
   }
   Box{
    OutlinedButton(onClick={subcategoryOpen=true},modifier=Modifier.fillMaxWidth()){Text("زیر‌دسته: "+subcategory)}
    DropdownMenu(expanded=subcategoryOpen,onDismissRequest={subcategoryOpen=false},modifier=Modifier.heightIn(max=360.dp)){
     selected.subcategories.forEach{item->DropdownMenuItem(text={Text(item)},onClick={subcategory=item;subcategoryOpen=false})}
    }
   }
   Text("نرخ پورسانت: "+formatRate(selected.rate),color=Blue,fontWeight=FontWeight.Bold)
   Text("مبنای محاسبه: قیمت کالا پیش از تخفیف؛ هزینه ارسال خارج از محاسبه است.",color=Muted,style=MaterialTheme.typography.labelSmall)
   Button(onClick={
    val p=price.toLongOrNull();val count=stock.toIntOrNull()
    if(name.isNotBlank()&&p!=null&&p>0&&count!=null&&count>=0&&products.size<20){add(name.trim(),p,count,category,subcategory);name="";price="";stock="1"}
   },enabled=products.size<20&&name.isNotBlank()&&(price.toLongOrNull()?:0L)>0,modifier=Modifier.fillMaxWidth()){Text("ثبت محصول")}
   Text("پلن رایگان: حداکثر ۲۰ محصول فعال هم‌زمان.",color=Muted,style=MaterialTheme.typography.labelSmall)
  }}
  item{Text("محصولات ("+products.size+"/20)",color=White,fontWeight=FontWeight.Bold)}
  items(products,key={it.id}){p->PanelBox{
   Row(verticalAlignment=Alignment.CenterVertically){
    Column(Modifier.weight(1f)){
     Text(p.name,color=White,fontWeight=FontWeight.Bold)
     Text(p.price.toString()+" تومان • موجودی "+p.stock,color=Blue)
     Text(p.category+" / "+p.subcategory+" • پورسانت "+formatRate(CategoryCatalog.find(p.category).rate),color=Muted,style=MaterialTheme.typography.labelSmall)
    }
    TextButton(onClick={remove(p.id)}){Text("حذف",color=Orange)}
   }
  }}
 }
}
@Composable private fun OrdersPage(orders:List<DemoOrder>){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("سفارش‌ها",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold);Text("هویت و اطلاعات تماس خریدار برای فروشگاه نمایش داده نمی‌شود.",color=Orange)};items(orders){OrderCard(it)};item{PanelBox{Text("مراحل ثبت خرید",color=White,fontWeight=FontWeight.Bold);Text("۱. پرداخت خریدار به فروشنده\n۲. ثبت اجباری رسید توسط خریدار\n۳. بررسی وضعیت پرداخت\n۴. آماده‌سازی و ارسال\n۵. تأیید تحویل",color=Muted)}}}}
@Composable private fun OrderCard(o:DemoOrder){PanelBox{Text(o.id,color=Orange,fontWeight=FontWeight.Bold);Text(o.item,color=White);Text(o.amount.toString()+" تومان",color=Blue);Text(o.status,color=Muted)}}
@Composable private fun OpportunitiesPage(){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("فرصت‌های خرید و فروش",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{PanelBox{Text("درخواست تأمین محصول",color=Orange,fontWeight=FontWeight.Bold);Text("تقاضای نمونه برای کیف دست‌دوز در تعداد محدود",color=White);Text("صنایع دستی • داده نمونه",color=Muted)}};item{PanelBox{Text("فرصت همکاری فروش",color=Blue,fontWeight=FontWeight.Bold);Text("پیشنهاد همکاری برای معرفی محصولات مکمل",color=White);Text("همکاری فروش • داده نمونه",color=Muted)}};item{PanelBox{Text("تقاضای فصلی",color=Purple,fontWeight=FontWeight.Bold);Text("پیشنهاد بازار برای محصولات هدیه",color=White)}}}}
@Composable private fun CustomersPage(){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("مشتریان",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{PanelBox{Text("مشتری تکرارشونده",color=Blue,fontWeight=FontWeight.Bold);Text("۳ سفارش نمونه • شناسه ناشناس C-104",color=White)}};item{PanelBox{Text("مشتری جدید",color=Purple,fontWeight=FontWeight.Bold);Text("اولین سفارش نمونه • شناسه ناشناس C-108",color=White)}};item{PanelBox{Text("حریم خصوصی",color=Orange,fontWeight=FontWeight.Bold);Text("اطلاعات هویتی و تماس خریدار به فروشگاه نمایش داده نمی‌شود. پیگیری از مسیرهای داخلی رینوویکس انجام می‌شود.",color=Muted)}}}}
@Composable private fun ShowcasePage(products:List<Product>){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("ویترین فروشگاه",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{PanelBox{Text("پیش‌نمایش ویترین",color=Orange,fontWeight=FontWeight.Bold);Text("صفحه معرفی محصول و لینک خرید در نسخه متصل فعال می‌شود.",color=Muted)}};items(products){PanelBox{Text(it.name,color=White,fontWeight=FontWeight.Bold);Text(it.price.toString()+" تومان",color=Blue);Text(it.category+" / "+it.subcategory+" • موجودی "+it.stock,color=Muted)}}}}
@Composable private fun AnalyticsPage(products:List<Product>,orders:List<DemoOrder>){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("تحلیل فروش",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{Row(horizontalArrangement=Arrangement.spacedBy(7.dp)){Metric("سفارش نمونه",orders.size.toString(),Orange,Modifier.weight(1f));Metric("جمع نمونه",orders.sumOf{it.amount}.toString(),Blue,Modifier.weight(1f))}};item{PanelBox{Text("پیشنهادهای بهبود",color=Purple,fontWeight=FontWeight.Bold);Text("• موجودی کم را بررسی کن.\n• سفارش‌های منتظر رسید را پیگیری کن.\n• محتوای ویترین را به‌روزرسانی کن.\nمحصولات ثبت‌شده: "+products.size,color=Muted)}};item{Text("آمار این صفحه آزمایشی است.",color=Muted)}}}
@Composable private fun FinancePage(){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp),contentPadding=PaddingValues(bottom=12.dp)){item{Text("امور مالی و پورسانت",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{Metric("وضعیت حساب","آزمایشی",Orange)};item{PanelBox{Text("قاعده محاسبه پورسانت",color=White,fontWeight=FontWeight.Bold);Text("مبلغ مبنا = قیمت کالا پیش از تخفیف فروشگاه؛ هزینه ارسال از مبنا حذف می‌شود. پورسانت فقط پس از تکمیل سفارش منتسب محاسبه می‌شود.",color=Muted);Text("فرمول: قیمت کالا پیش از تخفیف × نرخ دسته‌بندی",color=Blue,fontWeight=FontWeight.Bold)}};item{PanelBox{Text("نرخ‌های دسته‌بندی",color=Orange,fontWeight=FontWeight.Bold);Text("نرخ هر محصول از دسته‌بندی اصلی آن تعیین می‌شود؛ زیر‌دسته برای تفکیک و گزارش نگهداری می‌شود.",color=Muted)}};items(CategoryCatalog.all){c->PanelBox{Row(verticalAlignment=Alignment.CenterVertically){Text(c.title,color=White,modifier=Modifier.weight(1f));Text(formatRate(c.rate),color=Blue,fontWeight=FontWeight.Bold)}}};item{PanelBox{Text("فرایند پورسانت",color=White,fontWeight=FontWeight.Bold);Text("ثبت سفارش منتسب ← نهایی‌شدن سفارش ← محاسبه پورسانت ← درخواست تسویه فروشگاه ← بررسی مستقل مسئول مالی رینوویکس",color=Muted)}};item{PanelBox{Text("بدون تراکنش واقعی",color=Orange,fontWeight=FontWeight.Bold);Text("هیچ پرداخت، انتقال بانکی یا تسویه‌ای از این نسخه انجام نمی‌شود.",color=Muted)}}}}
@Composable private fun AssistantPage(q:String,onQ:(String)->Unit,a:String,ask:()->Unit){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("دستیار فروشگاه",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{PanelBox{Text("نسخه محلی قاعده‌محور",color=Orange,fontWeight=FontWeight.Bold);Text("مدل هوش مصنوعی ابری هنوز متصل نیست.",color=Muted)}};item{OutlinedTextField(q,onQ,label={Text("درباره محصولات یا سفارش‌ها بپرس")},modifier=Modifier.fillMaxWidth(),minLines=3)};item{Button(onClick=ask,modifier=Modifier.fillMaxWidth()){Text("دریافت پاسخ")}};if(a.isNotBlank())item{PanelBox{Text(a,color=White)}}}}
private fun answerLocal(q:String,p:List<Product>,o:List<DemoOrder>):String{if(q.isBlank())return "ابتدا پرسش خود را وارد کن.";return when{q.contains("محصول")||q.contains("قیمت")||q.contains("موجودی")->if(p.isEmpty())"محصولی ثبت نشده است." else p.joinToString("\n"){"• "+it.name+": "+it.price+" تومان، موجودی "+it.stock};q.contains("سفارش")||q.contains("ارسال")->o.joinToString("\n"){"• "+it.id+": "+it.status};else->"درباره محصولات، قیمت، موجودی یا سفارش‌ها سؤال کن."}}
@Composable private fun PhotoPage(){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("استودیوی عکس هوش مصنوعی",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{PanelBox{Text("سه پردازش موفق رایگان",color=Orange,fontWeight=FontWeight.Bold);Text("سیاست قابلیت: سه پردازش موفق رایگان برای هر فروشگاه؛ اصل تصویر محصول باید حفظ شود.",color=Muted)}};item{PanelBox{Text("هنوز متصل نشده",color=Blue,fontWeight=FontWeight.Bold);Text("انتخاب تصویر، پردازش واقعی و اتصال سرویس تصویر در نسخه بعدی پیاده‌سازی می‌شود.",color=Muted)}}}}
@Composable private fun SupportPage(msg:String,onMsg:(String)->Unit,submit:()->Unit){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("پشتیبانی",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{PanelBox{Text("ثبت درخواست آزمایشی",color=Orange,fontWeight=FontWeight.Bold);OutlinedTextField(msg,onMsg,label={Text("شرح درخواست")},modifier=Modifier.fillMaxWidth(),minLines=4);Button(onClick=submit,modifier=Modifier.fillMaxWidth()){Text("ثبت درخواست")}}};item{Text("اتصال واقعی به سامانه پشتیبانی فعال نیست.",color=Muted)}}}
@Composable private fun RulesPage(){LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("قوانین فروشنده",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{Rule("تعهدات فروشنده","ارائه اطلاعات دقیق کالا، حفظ موجودی، بسته‌بندی و ارسال به‌موقع بر عهده فروشنده است.")};item{Rule("پرداخت و رسید","خریدار وجه را مستقیم به فروشنده می‌پردازد و باید رسید را در رینوویکس ثبت کند. ادعای پرداخت بدون رسید، خرید تکمیل‌شده نیست.")};item{Rule("پورسانت","پورسانت طبق دسته‌بندی و قواعد مصوب محاسبه و تسویه پس از بررسی مستقل مالی انجام می‌شود.")};item{Rule("حریم خصوصی","هویت و اطلاعات تماس خریدار محرمانه است و پیگیری از مسیر رسمی پلتفرم انجام می‌شود.")};item{Rule("لغو و مرجوعی","درخواست لغو، مرجوعی و شکایت از مسیر رسمی رینوویکس پیگیری می‌شود.")}}}
@Composable private fun Rule(title:String,body:String){PanelBox{Text(title,color=Orange,fontWeight=FontWeight.Bold);Text(body,color=Muted)}}
@Composable private fun SettingsPage(store:String,save:(String)->Unit){var name by remember(store){mutableStateOf(store)};LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)){item{Text("تنظیمات فروشگاه",color=White,style=MaterialTheme.typography.titleLarge,fontWeight=FontWeight.Bold)};item{PanelBox{Text("اطلاعات فروشگاه",color=Orange,fontWeight=FontWeight.Bold);OutlinedTextField(name,{name=it},label={Text("نام نمایشی فروشگاه")},modifier=Modifier.fillMaxWidth());Button(onClick={if(name.isNotBlank())save(name.trim())},modifier=Modifier.fillMaxWidth()){Text("ذخیره")}}};item{PanelBox{Text("پلن رایگان",color=Blue,fontWeight=FontWeight.Bold);Text("حداکثر ۲۰ محصول فعال هم‌زمان؛ انتخاب محصول برای حذف یا جایگزینی با فروشگاه است.",color=Muted)}};item{PanelBox{Text("امنیت حساب",color=Purple,fontWeight=FontWeight.Bold);Text("احراز هویت و مدیریت نشست‌ها هنوز به سرور متصل نشده‌اند.",color=Muted)}}}}
private fun loadProducts(prefs:android.content.SharedPreferences):List<Product>{return try{val a=JSONArray(prefs.getString("products","[]"));(0 until a.length()).map{i->val o=a.getJSONObject(i);Product(o.getLong("id"),o.getString("name"),o.getLong("price"),o.getInt("stock"),o.optString("category",CategoryCatalog.all.first().title),o.optString("subcategory",CategoryCatalog.find(o.optString("category",CategoryCatalog.all.first().title)).subcategories.first()))}}catch(_:Exception){emptyList()}}
