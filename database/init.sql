CREATE DATABASE IF NOT EXISTS eat_today CHARACTER SET utf8mb4;
USE eat_today;
SET NAMES utf8mb4;

CREATE TABLE dishes (
	id INTEGER NOT NULL AUTO_INCREMENT,
	name VARCHAR(80),
	price INTEGER NOT NULL,
	category VARCHAR(40),
	taste VARCHAR(40),
	cuisine VARCHAR(40),
	ingredients JSON,
	nutrition JSON,
	PRIMARY KEY (id),
	UNIQUE (name)
)
;

CREATE TABLE users (
	id INTEGER NOT NULL AUTO_INCREMENT,
	username VARCHAR(64) NOT NULL,
	password_hash VARCHAR(200) NOT NULL,
	preferences JSON,
	restrictions JSON,
	PRIMARY KEY (id),
	UNIQUE (username)
)
;

CREATE TABLE diet_records (
	id INTEGER NOT NULL AUTO_INCREMENT,
	user_id INTEGER,
	record_date VARCHAR(10),
	details JSON,
	request_id VARCHAR(64),
	PRIMARY KEY (id),
	UNIQUE (user_id, request_id),
	FOREIGN KEY(user_id) REFERENCES users (id)
)
;
CREATE INDEX ix_diet_records_user_id ON diet_records (user_id);
CREATE INDEX ix_diet_records_record_date ON diet_records (record_date);

CREATE TABLE favorites (
	user_id INTEGER NOT NULL,
	dish_id INTEGER NOT NULL,
	PRIMARY KEY (user_id, dish_id),
	FOREIGN KEY(user_id) REFERENCES users (id),
	FOREIGN KEY(dish_id) REFERENCES dishes (id)
)
;

CREATE TABLE ocr_results (
	id INTEGER NOT NULL AUTO_INCREMENT,
	user_id INTEGER,
	data JSON,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id)
)
;

CREATE TABLE rooms (
	id INTEGER NOT NULL AUTO_INCREMENT,
	owner_id INTEGER,
	invite_code VARCHAR(10),
	snapshot_version INTEGER NOT NULL,
	state JSON,
	PRIMARY KEY (id),
	FOREIGN KEY(owner_id) REFERENCES users (id),
	UNIQUE (invite_code)
)
;

CREATE TABLE sessions (
	id VARCHAR(64) NOT NULL,
	user_id INTEGER,
	expires INTEGER,
	PRIMARY KEY (id),
	FOREIGN KEY(user_id) REFERENCES users (id)
)
;
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (1,'宫保鸡丁',2600,'荤菜','川菜','偏辣','["鸡肉", "花生", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (2,'水煮牛肉',3800,'荤菜','川菜','偏辣','["牛肉", "辣椒", "豆芽"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (3,'鱼香肉丝',2200,'荤菜','川菜','偏辣','["猪肉", "木耳", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (4,'回锅肉',2800,'荤菜','川菜','偏辣','["猪肉", "蒜苗", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (5,'辣子鸡',3200,'荤菜','川菜','偏辣','["鸡肉", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (6,'麻辣香锅',4500,'荤菜','川菜','偏辣','[]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (7,'口水鸡',2600,'荤菜','川菜','偏辣','["鸡肉", "花生", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (8,'青椒肉丝',1900,'荤菜','川菜','偏辣','["猪肉", "青椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (9,'香辣虾',4200,'荤菜','川菜','偏辣','["虾", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (10,'酸菜鱼',4800,'荤菜','川菜','偏辣','["鱼", "酸菜", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (11,'白切鸡',3200,'荤菜','粤菜','清淡','["鸡肉", "姜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (12,'清蒸鲈鱼',5600,'荤菜','粤菜','清淡','["鱼", "姜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (13,'虾仁滑蛋',2600,'荤菜','粤菜','清淡','["虾", "鸡蛋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (14,'豉汁排骨',2800,'荤菜','粤菜','清淡','["猪肉", "大豆"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (15,'姜葱鸡',2900,'荤菜','粤菜','清淡','["鸡肉", "姜", "葱"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (16,'西兰花炒牛肉',3100,'荤菜','粤菜','清淡','["牛肉", "西兰花"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (17,'蜜汁叉烧',3300,'荤菜','粤菜','清淡','["猪肉", "蜂蜜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (18,'蒸肉饼',2100,'荤菜','粤菜','清淡','["猪肉", "香菇"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (19,'蒜蓉扇贝',3500,'荤菜','粤菜','清淡','["扇贝", "蒜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (20,'白灼虾',4200,'荤菜','粤菜','清淡','["虾", "姜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (21,'糖醋排骨',3000,'荤菜','苏菜','酸甜','["猪肉", "糖", "醋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (22,'松鼠桂鱼',8800,'荤菜','苏菜','酸甜','["鱼", "松子", "糖", "醋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (23,'糖醋里脊',2800,'荤菜','苏菜','酸甜','["猪肉", "小麦", "糖", "醋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (24,'菠萝鸡丁',2200,'荤菜','苏菜','酸甜','["鸡肉", "菠萝"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (25,'番茄牛腩',3600,'荤菜','苏菜','酸甜','["牛肉", "番茄"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (26,'茄汁虾球',3800,'荤菜','苏菜','酸甜','["虾", "番茄"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (27,'梅汁鸭',2800,'荤菜','苏菜','酸甜','["鸭肉", "青梅"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (28,'橙汁鸡排',2400,'荤菜','苏菜','酸甜','["鸡肉", "橙子", "小麦"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (29,'山楂排骨',3200,'荤菜','苏菜','酸甜','["猪肉", "山楂"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (30,'糖醋鱼片',2600,'荤菜','苏菜','酸甜','["鱼", "醋", "糖"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (31,'蒜蓉生菜',1000,'素菜','家常','清淡','["生菜", "蒜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (32,'清炒菜心',1200,'素菜','家常','清淡','["菜心"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (33,'香菇青菜',1200,'素菜','家常','清淡','["香菇", "青菜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (34,'清炒西兰花',1400,'素菜','家常','清淡','["西兰花"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (35,'凉拌黄瓜',800,'素菜','家常','清淡','["黄瓜", "蒜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (36,'木耳山药',1600,'素菜','家常','清淡','["木耳", "山药"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (37,'清炒藕片',1300,'素菜','家常','清淡','["莲藕"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (38,'蒜泥菠菜',1200,'素菜','家常','清淡','["菠菜", "蒜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (39,'白菜豆腐',1300,'素菜','家常','清淡','["白菜", "大豆"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (40,'清炒莴笋',1200,'素菜','家常','清淡','["莴笋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (41,'酸辣土豆丝',1000,'素菜','川菜','偏辣','["土豆", "辣椒", "醋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (42,'麻辣豆腐',1400,'素菜','川菜','偏辣','["大豆", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (43,'干煸四季豆',1600,'素菜','川菜','偏辣','["四季豆", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (44,'手撕包菜',1200,'素菜','川菜','偏辣','["包菜", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (45,'麻辣藕片',1300,'素菜','川菜','偏辣','["莲藕", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (46,'虎皮青椒',1400,'素菜','川菜','偏辣','["青椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (47,'香辣花生',900,'素菜','川菜','偏辣','["花生", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (48,'凉拌豆皮',1200,'素菜','川菜','偏辣','["大豆", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (49,'鱼香茄子',1600,'素菜','川菜','偏辣','["茄子", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (50,'红油莴笋',1200,'素菜','川菜','偏辣','["莴笋", "辣椒"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (51,'蛋炒饭',1200,'主食','家常','咸鲜','["大米", "鸡蛋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (52,'牛肉面',1800,'主食','家常','咸鲜','["牛肉", "小麦"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (53,'鲜肉馄饨',1400,'主食','家常','咸鲜','["猪肉", "小麦"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (54,'虾仁炒饭',1800,'主食','家常','咸鲜','["虾", "大米", "鸡蛋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (55,'香菇鸡肉饭',1900,'主食','家常','咸鲜','["香菇", "鸡肉", "大米"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (56,'葱油拌面',1000,'主食','家常','咸鲜','["葱", "小麦"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (57,'白菜水饺',1600,'主食','家常','咸鲜','["白菜", "猪肉", "小麦"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (58,'三鲜炒粉',1500,'主食','家常','咸鲜','[]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (59,'番茄鸡蛋面',1300,'主食','家常','咸鲜','["番茄", "鸡蛋", "小麦"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (60,'鸡丝凉面',1500,'主食','家常','咸鲜','["鸡肉", "小麦", "花生"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (61,'米饭',200,'主食','家常','清淡','["大米"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (62,'馒头',200,'主食','家常','清淡','["小麦"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (63,'白粥',400,'主食','家常','清淡','["大米"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (64,'小米粥',500,'主食','家常','清淡','["小米"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (65,'蒸玉米',500,'主食','家常','清淡','["玉米"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (66,'烤红薯',600,'主食','家常','清淡','["红薯"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (67,'南瓜粥',600,'主食','家常','清淡','["南瓜", "大米"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (68,'杂粮饭',500,'主食','家常','清淡','["大米", "燕麦"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (69,'素包子',300,'主食','家常','清淡','["青菜", "小麦"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (70,'米粉',900,'主食','家常','清淡','["大米"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (71,'紫菜蛋汤',1000,'汤羹','家常','清淡','["紫菜", "鸡蛋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (72,'番茄蛋汤',1200,'汤羹','家常','清淡','["番茄", "鸡蛋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (73,'冬瓜排骨汤',2500,'汤羹','家常','清淡','["冬瓜", "猪肉"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (74,'山药鸡汤',2600,'汤羹','家常','清淡','["山药", "鸡肉"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (75,'菌菇汤',1600,'汤羹','家常','清淡','["香菇", "金针菇"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (76,'海带豆腐汤',1400,'汤羹','家常','清淡','["海带", "大豆"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (77,'丝瓜汤',1200,'汤羹','家常','清淡','["丝瓜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (78,'玉米排骨汤',2600,'汤羹','家常','清淡','["玉米", "猪肉"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (79,'青菜汤',900,'汤羹','家常','清淡','["青菜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (80,'鲫鱼汤',2600,'汤羹','家常','清淡','["鱼", "姜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (81,'盐水鸭',2600,'凉菜','苏菜','咸鲜','["鸭肉"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (82,'五香牛肉',3200,'凉菜','苏菜','咸鲜','["牛肉"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (83,'凉拌木耳',1000,'凉菜','苏菜','咸鲜','["木耳", "蒜"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (84,'陈醋花生',900,'凉菜','苏菜','咸鲜','["落花生", "醋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (85,'海蜇丝',2300,'凉菜','苏菜','咸鲜','["海蜇"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (86,'五香豆干',1000,'凉菜','苏菜','咸鲜','["大豆"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (87,'凉拌海带',900,'凉菜','苏菜','咸鲜','["海带"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (88,'葱油鸡',2400,'凉菜','苏菜','咸鲜','["鸡肉", "葱"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (89,'毛豆',800,'凉菜','苏菜','咸鲜','["大豆"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (90,'凉拌三丝',1200,'凉菜','苏菜','咸鲜','[]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (91,'双皮奶',1200,'甜品','粤菜','香甜','["牛奶", "鸡蛋"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (92,'红豆沙',900,'甜品','粤菜','香甜','["红豆", "糖"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (93,'绿豆汤',800,'甜品','粤菜','香甜','["绿豆", "糖"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (94,'芒果西米露',1500,'甜品','粤菜','香甜','["芒果", "牛奶", "西米"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (95,'花生糊',1000,'甜品','粤菜','香甜','["花生", "糖"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (96,'芝麻糊',1000,'甜品','粤菜','香甜','["芝麻", "糖"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (97,'银耳羹',1200,'甜品','粤菜','香甜','["银耳", "糖"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (98,'水果拼盘',2200,'甜品','粤菜','香甜','[]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (99,'椰汁糕',1300,'甜品','粤菜','香甜','["椰子", "牛奶"]');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients) VALUES (100,'姜撞奶',1300,'甜品','粤菜','香甜','["姜", "牛奶"]');
UPDATE dishes SET nutrition=JSON_OBJECT('energy_kcal',116,'source','北京市卫健委《喝粥有营养吗？》2024-11-21') WHERE name='米饭';
