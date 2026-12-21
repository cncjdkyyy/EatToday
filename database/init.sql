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
CREATE INDEX ix_diet_records_record_date ON diet_records (record_date);
CREATE INDEX ix_diet_records_user_id ON diet_records (user_id);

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

CREATE TABLE recoveries (
	user_id INTEGER NOT NULL,
	question VARCHAR(120) NOT NULL,
	answer_hash VARCHAR(200) NOT NULL,
	PRIMARY KEY (user_id),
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
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (1,'宫保鸡丁',2600,'荤菜','川菜','偏辣','["鸡肉", "花生", "辣椒"]','{"energy_kcal": 204, "protein_g": 13.5, "fat_g": 12.5, "carbs_g": 10.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (2,'水煮牛肉',3800,'荤菜','川菜','偏辣','["牛肉", "辣椒", "豆芽"]','{"energy_kcal": 186, "protein_g": 15.0, "fat_g": 11.5, "carbs_g": 4.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (3,'鱼香肉丝',2200,'荤菜','川菜','偏辣','["猪肉", "木耳", "辣椒"]','{"energy_kcal": 158, "protein_g": 9.5, "fat_g": 9.5, "carbs_g": 9.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (4,'回锅肉',2800,'荤菜','川菜','偏辣','["猪肉", "蒜苗", "辣椒"]','{"energy_kcal": 271, "protein_g": 12.0, "fat_g": 22.0, "carbs_g": 6.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (5,'辣子鸡',3200,'荤菜','川菜','偏辣','["鸡肉", "辣椒"]','{"energy_kcal": 240, "protein_g": 16.0, "fat_g": 17.0, "carbs_g": 6.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (6,'麻辣香锅',4500,'荤菜','川菜','偏辣','[]','{"energy_kcal": 220, "protein_g": 12.0, "fat_g": 16.0, "carbs_g": 8.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (7,'口水鸡',2600,'荤菜','川菜','偏辣','["鸡肉", "花生", "辣椒"]','{"energy_kcal": 198, "protein_g": 15.0, "fat_g": 13.5, "carbs_g": 4.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (8,'青椒肉丝',1900,'荤菜','川菜','偏辣','["猪肉", "青椒"]','{"energy_kcal": 150, "protein_g": 11.0, "fat_g": 9.5, "carbs_g": 5.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (9,'香辣虾',4200,'荤菜','川菜','偏辣','["虾", "辣椒"]','{"energy_kcal": 165, "protein_g": 16.5, "fat_g": 8.5, "carbs_g": 6.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (10,'酸菜鱼',4800,'荤菜','川菜','偏辣','["鱼", "酸菜", "辣椒"]','{"energy_kcal": 128, "protein_g": 13.5, "fat_g": 6.5, "carbs_g": 3.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (11,'白切鸡',3200,'荤菜','粤菜','清淡','["鸡肉", "姜"]','{"energy_kcal": 172, "protein_g": 20.0, "fat_g": 9.5, "carbs_g": 0.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (12,'清蒸鲈鱼',5600,'荤菜','粤菜','清淡','["鱼", "姜"]','{"energy_kcal": 110, "protein_g": 17.5, "fat_g": 4.0, "carbs_g": 0.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (13,'虾仁滑蛋',2600,'荤菜','粤菜','清淡','["虾", "鸡蛋"]','{"energy_kcal": 142, "protein_g": 13.0, "fat_g": 8.0, "carbs_g": 3.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (14,'豉汁排骨',2800,'荤菜','粤菜','清淡','["猪肉", "大豆"]','{"energy_kcal": 208, "protein_g": 14.5, "fat_g": 14.5, "carbs_g": 5.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (15,'姜葱鸡',2900,'荤菜','粤菜','清淡','["鸡肉", "姜", "葱"]','{"energy_kcal": 168, "protein_g": 19.0, "fat_g": 9.5, "carbs_g": 1.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (16,'西兰花炒牛肉',3100,'荤菜','粤菜','清淡','["牛肉", "西兰花"]','{"energy_kcal": 112, "protein_g": 10.5, "fat_g": 5.5, "carbs_g": 5.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (17,'蜜汁叉烧',3300,'荤菜','粤菜','清淡','["猪肉", "蜂蜜"]','{"energy_kcal": 235, "protein_g": 17.0, "fat_g": 11.0, "carbs_g": 16.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (18,'蒸肉饼',2100,'荤菜','粤菜','清淡','["猪肉", "香菇"]','{"energy_kcal": 197, "protein_g": 12.5, "fat_g": 14.5, "carbs_g": 4.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (19,'蒜蓉扇贝',3500,'荤菜','粤菜','清淡','["扇贝", "蒜"]','{"energy_kcal": 95, "protein_g": 13.5, "fat_g": 2.5, "carbs_g": 5.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (20,'白灼虾',4200,'荤菜','粤菜','清淡','["虾", "姜"]','{"energy_kcal": 95, "protein_g": 19.0, "fat_g": 1.5, "carbs_g": 1.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (21,'糖醋排骨',3000,'荤菜','苏菜','酸甜','["猪肉", "糖", "醋"]','{"energy_kcal": 282, "protein_g": 13.0, "fat_g": 18.0, "carbs_g": 17.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (22,'松鼠桂鱼',8800,'荤菜','苏菜','酸甜','["鱼", "松子", "糖", "醋"]','{"energy_kcal": 215, "protein_g": 13.5, "fat_g": 11.0, "carbs_g": 15.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (23,'糖醋里脊',2800,'荤菜','苏菜','酸甜','["猪肉", "小麦", "糖", "醋"]','{"energy_kcal": 246, "protein_g": 12.0, "fat_g": 13.0, "carbs_g": 20.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (24,'菠萝鸡丁',2200,'荤菜','苏菜','酸甜','["鸡肉", "菠萝"]','{"energy_kcal": 158, "protein_g": 13.0, "fat_g": 7.0, "carbs_g": 10.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (25,'番茄牛腩',3600,'荤菜','苏菜','酸甜','["牛肉", "番茄"]','{"energy_kcal": 142, "protein_g": 12.0, "fat_g": 8.0, "carbs_g": 5.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (26,'茄汁虾球',3800,'荤菜','苏菜','酸甜','["虾", "番茄"]','{"energy_kcal": 142, "protein_g": 14.5, "fat_g": 5.0, "carbs_g": 9.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (27,'梅汁鸭',2800,'荤菜','苏菜','酸甜','["鸭肉", "青梅"]','{"energy_kcal": 204, "protein_g": 15.0, "fat_g": 13.0, "carbs_g": 7.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (28,'橙汁鸡排',2400,'荤菜','苏菜','酸甜','["鸡肉", "橙子", "小麦"]','{"energy_kcal": 212, "protein_g": 15.5, "fat_g": 10.0, "carbs_g": 14.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (29,'山楂排骨',3200,'荤菜','苏菜','酸甜','["猪肉", "山楂"]','{"energy_kcal": 248, "protein_g": 13.0, "fat_g": 16.0, "carbs_g": 12.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (30,'糖醋鱼片',2600,'荤菜','苏菜','酸甜','["鱼", "醋", "糖"]','{"energy_kcal": 172, "protein_g": 13.5, "fat_g": 6.5, "carbs_g": 15.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (31,'蒜蓉生菜',1000,'素菜','家常','清淡','["生菜", "蒜"]','{"energy_kcal": 48, "protein_g": 1.8, "fat_g": 2.8, "carbs_g": 3.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (32,'清炒菜心',1200,'素菜','家常','清淡','["菜心"]','{"energy_kcal": 45, "protein_g": 2.0, "fat_g": 2.5, "carbs_g": 3.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (33,'香菇青菜',1200,'素菜','家常','清淡','["香菇", "青菜"]','{"energy_kcal": 52, "protein_g": 2.2, "fat_g": 2.8, "carbs_g": 4.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (34,'清炒西兰花',1400,'素菜','家常','清淡','["西兰花"]','{"energy_kcal": 55, "protein_g": 3.2, "fat_g": 2.8, "carbs_g": 4.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (35,'凉拌黄瓜',800,'素菜','家常','清淡','["黄瓜", "蒜"]','{"energy_kcal": 32, "protein_g": 1.0, "fat_g": 1.5, "carbs_g": 3.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (36,'木耳山药',1600,'素菜','家常','清淡','["木耳", "山药"]','{"energy_kcal": 68, "protein_g": 2.0, "fat_g": 2.5, "carbs_g": 10.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (37,'清炒藕片',1300,'素菜','家常','清淡','["莲藕"]','{"energy_kcal": 62, "protein_g": 1.8, "fat_g": 2.5, "carbs_g": 8.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (38,'蒜泥菠菜',1200,'素菜','家常','清淡','["菠菜", "蒜"]','{"energy_kcal": 55, "protein_g": 2.6, "fat_g": 3.0, "carbs_g": 4.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (39,'白菜豆腐',1300,'素菜','家常','清淡','["白菜", "大豆"]','{"energy_kcal": 68, "protein_g": 4.5, "fat_g": 3.8, "carbs_g": 4.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (40,'清炒莴笋',1200,'素菜','家常','清淡','["莴笋"]','{"energy_kcal": 42, "protein_g": 1.2, "fat_g": 2.3, "carbs_g": 4.2, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (41,'酸辣土豆丝',1000,'素菜','川菜','偏辣','["土豆", "辣椒", "醋"]','{"energy_kcal": 92, "protein_g": 1.8, "fat_g": 4.5, "carbs_g": 11.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (42,'麻辣豆腐',1400,'素菜','川菜','偏辣','["大豆", "辣椒"]','{"energy_kcal": 118, "protein_g": 7.0, "fat_g": 8.0, "carbs_g": 5.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (43,'干煸四季豆',1600,'素菜','川菜','偏辣','["四季豆", "辣椒"]','{"energy_kcal": 105, "protein_g": 3.0, "fat_g": 7.0, "carbs_g": 7.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (44,'手撕包菜',1200,'素菜','川菜','偏辣','["包菜", "辣椒"]','{"energy_kcal": 62, "protein_g": 1.6, "fat_g": 4.0, "carbs_g": 5.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (45,'麻辣藕片',1300,'素菜','川菜','偏辣','["莲藕", "辣椒"]','{"energy_kcal": 78, "protein_g": 1.8, "fat_g": 3.8, "carbs_g": 9.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (46,'虎皮青椒',1400,'素菜','川菜','偏辣','["青椒"]','{"energy_kcal": 95, "protein_g": 1.8, "fat_g": 6.5, "carbs_g": 7.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (47,'香辣花生',900,'素菜','川菜','偏辣','["花生", "辣椒"]','{"energy_kcal": 420, "protein_g": 16.0, "fat_g": 32.0, "carbs_g": 18.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (48,'凉拌豆皮',1200,'素菜','川菜','偏辣','["大豆", "辣椒"]','{"energy_kcal": 160, "protein_g": 12.0, "fat_g": 9.0, "carbs_g": 7.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (49,'鱼香茄子',1600,'素菜','川菜','偏辣','["茄子", "辣椒"]','{"energy_kcal": 118, "protein_g": 2.0, "fat_g": 8.5, "carbs_g": 8.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (50,'红油莴笋',1200,'素菜','川菜','偏辣','["莴笋", "辣椒"]','{"energy_kcal": 52, "protein_g": 1.2, "fat_g": 3.2, "carbs_g": 4.2, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (51,'蛋炒饭',1200,'主食','家常','咸鲜','["大米", "鸡蛋"]','{"energy_kcal": 182, "protein_g": 5.5, "fat_g": 6.5, "carbs_g": 25.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (52,'牛肉面',1800,'主食','家常','咸鲜','["牛肉", "小麦"]','{"energy_kcal": 122, "protein_g": 6.5, "fat_g": 3.5, "carbs_g": 16.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (53,'鲜肉馄饨',1400,'主食','家常','咸鲜','["猪肉", "小麦"]','{"energy_kcal": 165, "protein_g": 8.0, "fat_g": 6.5, "carbs_g": 19.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (54,'虾仁炒饭',1800,'主食','家常','咸鲜','["虾", "大米", "鸡蛋"]','{"energy_kcal": 172, "protein_g": 7.0, "fat_g": 5.5, "carbs_g": 23.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (55,'香菇鸡肉饭',1900,'主食','家常','咸鲜','["香菇", "鸡肉", "大米"]','{"energy_kcal": 165, "protein_g": 9.0, "fat_g": 4.5, "carbs_g": 22.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (56,'葱油拌面',1000,'主食','家常','咸鲜','["葱", "小麦"]','{"energy_kcal": 186, "protein_g": 5.0, "fat_g": 6.5, "carbs_g": 27.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (57,'白菜水饺',1600,'主食','家常','咸鲜','["白菜", "猪肉", "小麦"]','{"energy_kcal": 168, "protein_g": 7.5, "fat_g": 6.5, "carbs_g": 20.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (58,'三鲜炒粉',1500,'主食','家常','咸鲜','[]','{"energy_kcal": 155, "protein_g": 5.5, "fat_g": 5.0, "carbs_g": 22.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (59,'番茄鸡蛋面',1300,'主食','家常','咸鲜','["番茄", "鸡蛋", "小麦"]','{"energy_kcal": 118, "protein_g": 5.5, "fat_g": 3.5, "carbs_g": 16.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (60,'鸡丝凉面',1500,'主食','家常','咸鲜','["鸡肉", "小麦", "花生"]','{"energy_kcal": 170, "protein_g": 8.0, "fat_g": 5.5, "carbs_g": 23.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (61,'米饭',200,'主食','家常','清淡','["大米"]','{"energy_kcal": 116, "protein_g": 2.6, "fat_g": 0.3, "carbs_g": 25.9, "source": "北京市卫健委《喝粥有营养吗？》2024-11-21"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (62,'馒头',200,'主食','家常','清淡','["小麦"]','{"energy_kcal": 223, "protein_g": 7.0, "fat_g": 1.1, "carbs_g": 47.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (63,'白粥',400,'主食','家常','清淡','["大米"]','{"energy_kcal": 46, "protein_g": 1.1, "fat_g": 0.3, "carbs_g": 9.9, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (64,'小米粥',500,'主食','家常','清淡','["小米"]','{"energy_kcal": 46, "protein_g": 1.4, "fat_g": 0.7, "carbs_g": 8.4, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (65,'蒸玉米',500,'主食','家常','清淡','["玉米"]','{"energy_kcal": 112, "protein_g": 4.0, "fat_g": 1.2, "carbs_g": 22.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (66,'烤红薯',600,'主食','家常','清淡','["红薯"]','{"energy_kcal": 102, "protein_g": 1.6, "fat_g": 0.3, "carbs_g": 23.6, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (67,'南瓜粥',600,'主食','家常','清淡','["南瓜", "大米"]','{"energy_kcal": 50, "protein_g": 1.2, "fat_g": 0.4, "carbs_g": 10.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (68,'杂粮饭',500,'主食','家常','清淡','["大米", "燕麦"]','{"energy_kcal": 122, "protein_g": 3.5, "fat_g": 0.9, "carbs_g": 26.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (69,'素包子',300,'主食','家常','清淡','["青菜", "小麦"]','{"energy_kcal": 205, "protein_g": 6.0, "fat_g": 4.5, "carbs_g": 35.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (70,'米粉',900,'主食','家常','清淡','["大米"]','{"energy_kcal": 110, "protein_g": 1.8, "fat_g": 0.4, "carbs_g": 25.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (71,'紫菜蛋汤',1000,'汤羹','家常','清淡','["紫菜", "鸡蛋"]','{"energy_kcal": 35, "protein_g": 2.8, "fat_g": 1.8, "carbs_g": 1.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (72,'番茄蛋汤',1200,'汤羹','家常','清淡','["番茄", "鸡蛋"]','{"energy_kcal": 38, "protein_g": 2.5, "fat_g": 2.0, "carbs_g": 2.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (73,'冬瓜排骨汤',2500,'汤羹','家常','清淡','["冬瓜", "猪肉"]','{"energy_kcal": 65, "protein_g": 5.0, "fat_g": 4.0, "carbs_g": 2.2, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (74,'山药鸡汤',2600,'汤羹','家常','清淡','["山药", "鸡肉"]','{"energy_kcal": 72, "protein_g": 6.0, "fat_g": 4.0, "carbs_g": 3.2, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (75,'菌菇汤',1600,'汤羹','家常','清淡','["香菇", "金针菇"]','{"energy_kcal": 32, "protein_g": 1.8, "fat_g": 1.2, "carbs_g": 3.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (76,'海带豆腐汤',1400,'汤羹','家常','清淡','["海带", "大豆"]','{"energy_kcal": 48, "protein_g": 3.5, "fat_g": 2.5, "carbs_g": 2.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (77,'丝瓜汤',1200,'汤羹','家常','清淡','["丝瓜"]','{"energy_kcal": 28, "protein_g": 1.2, "fat_g": 1.0, "carbs_g": 3.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (78,'玉米排骨汤',2600,'汤羹','家常','清淡','["玉米", "猪肉"]','{"energy_kcal": 78, "protein_g": 5.5, "fat_g": 4.8, "carbs_g": 4.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (79,'青菜汤',900,'汤羹','家常','清淡','["青菜"]','{"energy_kcal": 25, "protein_g": 1.5, "fat_g": 0.8, "carbs_g": 2.8, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (80,'鲫鱼汤',2600,'汤羹','家常','清淡','["鱼", "姜"]','{"energy_kcal": 75, "protein_g": 8.0, "fat_g": 4.0, "carbs_g": 1.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (81,'盐水鸭',2600,'凉菜','苏菜','咸鲜','["鸭肉"]','{"energy_kcal": 208, "protein_g": 20.0, "fat_g": 13.5, "carbs_g": 1.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (82,'五香牛肉',3200,'凉菜','苏菜','咸鲜','["牛肉"]','{"energy_kcal": 190, "protein_g": 24.0, "fat_g": 10.0, "carbs_g": 2.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (83,'凉拌木耳',1000,'凉菜','苏菜','咸鲜','["木耳", "蒜"]','{"energy_kcal": 48, "protein_g": 1.5, "fat_g": 2.5, "carbs_g": 5.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (84,'陈醋花生',900,'凉菜','苏菜','咸鲜','["落花生", "醋"]','{"energy_kcal": 380, "protein_g": 15.0, "fat_g": 28.0, "carbs_g": 18.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (85,'海蜇丝',2300,'凉菜','苏菜','咸鲜','["海蜇"]','{"energy_kcal": 60, "protein_g": 6.0, "fat_g": 0.5, "carbs_g": 8.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (86,'五香豆干',1000,'凉菜','苏菜','咸鲜','["大豆"]','{"energy_kcal": 180, "protein_g": 16.0, "fat_g": 9.0, "carbs_g": 8.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (87,'凉拌海带',900,'凉菜','苏菜','咸鲜','["海带"]','{"energy_kcal": 45, "protein_g": 1.5, "fat_g": 2.2, "carbs_g": 5.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (88,'葱油鸡',2400,'凉菜','苏菜','咸鲜','["鸡肉", "葱"]','{"energy_kcal": 188, "protein_g": 18.0, "fat_g": 12.0, "carbs_g": 1.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (89,'毛豆',800,'凉菜','苏菜','咸鲜','["大豆"]','{"energy_kcal": 123, "protein_g": 11.0, "fat_g": 5.0, "carbs_g": 8.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (90,'凉拌三丝',1200,'凉菜','苏菜','咸鲜','[]','{"energy_kcal": 90, "protein_g": 3.5, "fat_g": 4.5, "carbs_g": 9.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (91,'双皮奶',1200,'甜品','粤菜','香甜','["牛奶", "鸡蛋"]','{"energy_kcal": 125, "protein_g": 4.0, "fat_g": 5.5, "carbs_g": 15.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (92,'红豆沙',900,'甜品','粤菜','香甜','["红豆", "糖"]','{"energy_kcal": 165, "protein_g": 4.0, "fat_g": 1.0, "carbs_g": 35.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (93,'绿豆汤',800,'甜品','粤菜','香甜','["绿豆", "糖"]','{"energy_kcal": 60, "protein_g": 2.0, "fat_g": 0.3, "carbs_g": 12.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (94,'芒果西米露',1500,'甜品','粤菜','香甜','["芒果", "牛奶", "西米"]','{"energy_kcal": 110, "protein_g": 1.5, "fat_g": 2.5, "carbs_g": 21.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (95,'花生糊',1000,'甜品','粤菜','香甜','["花生", "糖"]','{"energy_kcal": 180, "protein_g": 5.5, "fat_g": 8.0, "carbs_g": 22.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (96,'芝麻糊',1000,'甜品','粤菜','香甜','["芝麻", "糖"]','{"energy_kcal": 175, "protein_g": 5.0, "fat_g": 8.5, "carbs_g": 20.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (97,'银耳羹',1200,'甜品','粤菜','香甜','["银耳", "糖"]','{"energy_kcal": 70, "protein_g": 0.6, "fat_g": 0.2, "carbs_g": 17.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (98,'水果拼盘',2200,'甜品','粤菜','香甜','[]','{"energy_kcal": 52, "protein_g": 0.8, "fat_g": 0.3, "carbs_g": 12.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (99,'椰汁糕',1300,'甜品','粤菜','香甜','["椰子", "牛奶"]','{"energy_kcal": 160, "protein_g": 2.5, "fat_g": 6.0, "carbs_g": 24.5, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
INSERT INTO dishes (id,name,price,category,cuisine,taste,ingredients,nutrition) VALUES (100,'姜撞奶',1300,'甜品','粤菜','香甜','["姜", "牛奶"]','{"energy_kcal": 118, "protein_g": 4.0, "fat_g": 5.0, "carbs_g": 14.0, "source": "课程估算：常见中式菜肴每 100 克参考值"}');
