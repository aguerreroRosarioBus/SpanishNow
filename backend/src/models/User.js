const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const bcrypt = require('bcryptjs');

const User = sequelize.define('User', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  name: {
    type: DataTypes.STRING(100),
    allowNull: false
  },
  email: {
    type: DataTypes.STRING(100),
    allowNull: false,
    unique: true,
    validate: {
      isEmail: true
    }
  },
  password: {
    type: DataTypes.STRING(255),
    allowNull: false
  },
  role: {
    type: DataTypes.ENUM('teacher', 'student'),
    allowNull: false,
    defaultValue: 'student'
  },
  // Admin capabilities on top of the role: array of keys from config/permissions.js (null = none).
  permissions: {
    type: DataTypes.JSON,
    allowNull: true
  },
  // Created from the admin panel to try the app; can be deleted with all its data.
  isTestAccount: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  // Usuario de prueba de Hotmart de esta docente (services/hotmartReviewer.js); null en las cuentas normales.
  reviewerForTeacherId: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  // Suspended accounts cannot sign in and their tokens stop working.
  suspendedAt: {
    type: DataTypes.DATE,
    allowNull: true
  },
  // Interface language and IANA time zone (null = not chosen yet). Independent of each other (I18N-02).
  locale: {
    type: DataTypes.ENUM('en', 'es'),
    allowNull: true
  },
  timeZone: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  timeZoneConfirmedAt: {
    type: DataTypes.DATE,
    allowNull: true
  },
  // Grouped email about unread chat messages (CHAT-09); the user turns it off from settings.
  chatUnreadEmail: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true
  }
}, {
  timestamps: true,
  tableName: 'users',
  hooks: {
    beforeCreate: async (user) => {
      if (user.password) {
        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(user.password, salt);
      }
    },
    beforeUpdate: async (user) => {
      if (user.changed('password')) {
        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(user.password, salt);
      }
    }
  }
});

// Instance method to compare passwords
User.prototype.comparePassword = async function(candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

module.exports = User;
